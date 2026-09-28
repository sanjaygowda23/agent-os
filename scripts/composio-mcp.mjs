#!/usr/bin/env node
/**
 * Turn a Composio API key into an agent-os integration.
 *
 * Composio is not a special case in this codebase — it is an MCP server over
 * `http`, like any other. But getting from "I have an API key" to a working
 * integration means finding an MCP server id in their dashboard, assembling a
 * URL with the right query parameters, and knowing which header carries the
 * key. This does that from the key alone and prints the config to paste.
 *
 *   node scripts/composio-mcp.mjs                    list your MCP servers
 *   node scripts/composio-mcp.mjs --create search    add a no-auth server
 *   node scripts/composio-mcp.mjs --user me          URL for a Composio user
 *   node scripts/composio-mcp.mjs --raw              dump the API responses
 *
 * The key is read from COMPOSIO_API_KEY in .env and is never printed back —
 * the config it produces has an empty `x-api-key` for you to fill in, so the
 * output is safe to paste into a chat or an issue.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const API_BASE = 'https://backend.composio.dev/api/v3.1';

function repoRoot() {
  let directory = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 10; depth += 1) {
    if (existsSync(join(directory, 'pnpm-workspace.yaml'))) return directory;
    const parent = resolve(directory, '..');
    if (parent === directory) break;
    directory = parent;
  }
  return process.cwd();
}

const ROOT = repoRoot();

/**
 * Read one value out of .env.
 *
 * Deliberately not dotenv: pnpm does not hoist it to the workspace root, so
 * importing it here would mean a root dependency for a script that needs one
 * line. A real environment variable still wins, as everywhere else.
 */
function fromEnvFile(name) {
  if (process.env[name]) return process.env[name];

  const path = join(ROOT, '.env');
  if (!existsSync(path)) return undefined;

  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (match?.[1] !== name) continue;
    return match[2].trim().replace(/^["']|["']$/g, '');
  }

  return undefined;
}

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? undefined : (args[index + 1] ?? true);
};

const apiKey = fromEnvFile('COMPOSIO_API_KEY')?.trim();

if (!apiKey) {
  console.error(
    [
      'COMPOSIO_API_KEY is not set.',
      '',
      `Add it to ${join(ROOT, '.env')}:`,
      '',
      '  COMPOSIO_API_KEY=your-composio-api-key',
      '',
      'It is only used by this script. The running services never read it —',
      'the key reaches Composio as a header on the integration you configure.',
    ].join('\n'),
  );
  process.exit(1);
}

/** One API call, with the body kept whatever it turns out to be. */
async function call(path) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { 'x-api-key': apiKey, accept: 'application/json' },
  });

  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text;
  }

  return { ok: response.ok, status: response.status, body };
}

/**
 * Find the servers in whatever the response looks like.
 *
 * Composio has moved this API more than once — v3 to v3.1, and the standalone
 * server endpoints are marked deprecated in favour of sessions. Rather than
 * assume a shape and print nothing when it changes, look for the first array
 * that looks like a list of servers and say so if there isn't one.
 */
function extractServers(body) {
  if (Array.isArray(body)) return body;
  if (!body || typeof body !== 'object') return null;

  for (const key of ['items', 'data', 'servers', 'results']) {
    if (Array.isArray(body[key])) return body[key];
  }

  return null;
}

async function post(path, body) {
  const response = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify(body),
  });

  const text = await response.text();
  let parsed;
  try {
    parsed = text ? JSON.parse(text) : undefined;
  } catch {
    parsed = text;
  }

  return { ok: response.ok, status: response.status, body: parsed };
}

/**
 * Toolkits that work with no OAuth and no connected account.
 *
 * Everything else needs an auth config, which needs a browser flow in the
 * Composio dashboard first — so these are the only ones this script can set
 * up unattended.
 */
const NO_AUTH_SETS = {
  search: ['composio_search'],
  news: ['hackernews'],
  weather: ['weathermap'],
  starter: ['composio_search', 'hackernews', 'weathermap', 'codeinterpreter'],
};

const raw = Boolean(flag('raw'));
const userId = typeof flag('user') === 'string' ? flag('user') : 'default';

console.log('Checking the key…');
const check = await call('/toolkits?limit=1');

if (check.status === 401 || check.status === 403) {
  console.error(`\nComposio rejected the key (${check.status}).`);
  console.error('Check COMPOSIO_API_KEY in .env, or regenerate it in the Composio dashboard.');
  if (raw) console.error(JSON.stringify(check.body, null, 2));
  process.exit(1);
}

if (!check.ok) {
  console.error(`\nComposio returned ${check.status} for /toolkits.`);
  console.error(JSON.stringify(check.body, null, 2));
  process.exit(1);
}

console.log('Key accepted.\n');

const create = flag('create');

if (create) {
  const apps = NO_AUTH_SETS[create] ?? (typeof create === 'string' ? create.split(',') : null);

  if (!apps) {
    console.error(`Unknown set "${create}". Try one of: ${Object.keys(NO_AUTH_SETS).join(', ')}`);
    console.error('Or pass toolkit slugs directly: --create composio_search,hackernews');
    process.exit(1);
  }

  const name = typeof flag('name') === 'string' ? flag('name') : 'agent-os';
  console.log(`Creating MCP server "${name}" with: ${apps.join(', ')}…`);

  // `no_auth_apps` is the field for toolkits that need no connected account;
  // `auth_config_ids` covers the ones that do, and must still be present.
  const made = await post('/mcp/servers', {
    name,
    auth_config_ids: [],
    no_auth_apps: apps,
  });

  if (!made.ok) {
    console.error(`\nComposio refused (${made.status}):`);
    console.error(JSON.stringify(made.body, null, 2));
    process.exit(1);
  }

  console.log(`Created. ${made.body?.allowed_tools?.length ?? '?'} tools.\n`);
}

const servers = await call('/mcp/servers');
if (raw) console.log(JSON.stringify(servers.body, null, 2), '\n');

const list = servers.ok ? extractServers(servers.body) : null;

if (!servers.ok) {
  console.log(`Could not list MCP servers (${servers.status}).`);
  console.log('Create one in the Composio dashboard under MCP, then re-run this.\n');
  if (!raw) console.log('Re-run with --raw to see what the API said.\n');
} else if (list === null) {
  console.log('The MCP server list came back in a shape this script did not expect.');
  console.log('Re-run with --raw and use the server id from the output.\n');
} else if (list.length === 0) {
  console.log('No MCP servers on this account yet.');
  console.log('Create one in the Composio dashboard (MCP → new server), pick the apps you');
  console.log('want the agent to reach, then re-run this.\n');
} else {
  console.log(`${list.length} MCP server${list.length === 1 ? '' : 's'}:\n`);

  for (const server of list) {
    const id = server.id ?? server.uuid ?? server.server_id ?? '(no id field)';
    const name = server.name ?? server.slug ?? '(unnamed)';
    const kits = Array.isArray(server.toolkits) ? `  [${server.toolkits.join(', ')}]` : '';
    console.log(`  ${name}  —  ${id}${kits}`);
  }

  const first = list[0];
  const id = first.id ?? first.uuid ?? first.server_id;

  if (id) {
    // Prefer the URL Composio itself returns. It has moved between /v3/ and
    // /v3.1/, and assembling it by hand is how this script goes stale.
    const base =
      first.mcp_url ?? first.url ?? `https://backend.composio.dev/v3.1/mcp/${id}`;
    const url = `${base}?user_id=${encodeURIComponent(userId)}`;

    console.log('\n' + '─'.repeat(72));
    console.log(`Integration config for "${first.name ?? first.slug ?? id}"`);
    console.log('─'.repeat(72));
    console.log('\nIn agent-os: Integrations → Composio, then set');
    console.log('\n  Transport: http');
    console.log('  Config:\n');
    console.log(
      JSON.stringify({ url, headers: { 'x-api-key': 'YOUR_COMPOSIO_API_KEY' } }, null, 2)
        .split('\n')
        .map((line) => `    ${line}`)
        .join('\n'),
    );
    console.log('\nReplace YOUR_COMPOSIO_API_KEY with the key from your .env, then Save and');
    console.log('press Test. The tools appear on the Tools page and can be assigned to an');
    console.log('agent from its Tools tab.');
    console.log(
      `\n"${userId}" is the Composio user id the connected accounts live under; pass a`,
    );
    console.log('different one with --user <id>.\n');
  }
}
