/**
 * Client for services/agent-runtime (roadmap Section 8).
 *
 * Transport is HTTP with SSE for streaming, per
 * docs/decisions/0003-worker-to-agent-runtime-transport.md. In Step 2 the API
 * calls the runtime directly; Step 8 moves the call behind BullMQ and
 * apps/worker without changing this client's shape.
 */
import { getServerEnv } from '@agent-os/config';
import { toolCatalogSchema, type ToolCatalog, type ToolDescriptor } from '@agent-os/tool-sdk';
import type { RuntimeStreamEvent, ToolCall } from '@agent-os/types';

/**
 * Headers for every request to the runtime.
 *
 * The runtime refuses any request without the shared internal token except
 * `/health` (services/agent-runtime/auth.py). It is the same token the runtime
 * sends back to the API's /internal routes, so one secret covers both ways.
 */
export function runtimeHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { 'x-internal-token': getServerEnv().INTERNAL_API_TOKEN, ...extra };
}

export interface RuntimeToolDefinition {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
  permissions: { mode: string; requires_approval: boolean };
  timeout_ms: number;
  retry_policy: { max_attempts: number; backoff_ms: number };
}

export interface RuntimeMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: ToolCall[] | null;
  tool_call_id?: string | null;
  name?: string | null;
}

/** One configured MCP server, as the runtime expects it. */
export interface RuntimeMcpServer {
  slug: string;
  name: string;
  transport: string;
  config: Record<string, unknown>;
}

export interface RuntimeMcpDiscovery {
  slug: string;
  name: string;
  ok: boolean;
  error: string | null;
  toolCount: number;
  tools: ToolDescriptor[];
}

/** An agent config as the runtime expects it. */
export interface RuntimeAgentConfig {
  id: string;
  name: string;
  system_prompt: string;
  model: string;
  temperature: number;
  max_tokens: number | null;
  max_iterations: number;
  role: string;
  can_delegate: boolean;
  max_delegation_depth: number;
}

/** An agent a supervisor may delegate to (Section 6). */
export interface RuntimeSubAgent {
  agent: RuntimeAgentConfig;
  description: string;
  tools: RuntimeToolDefinition[];
}

export interface RuntimeRunRequest {
  run_id: string;
  workspace_id: string;
  agent: RuntimeAgentConfig;
  history: RuntimeMessage[];
  message: string;
  tools: RuntimeToolDefinition[];
  /** Discovered at run time (Section 3 Phase 3). */
  mcp_servers: RuntimeMcpServer[];
  /** Agents this run may delegate to (Section 6). */
  sub_agents: RuntimeSubAgent[];
  depth: number;
}

export class AgentRuntimeError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'AgentRuntimeError';
    this.status = status;
  }
}

/**
 * Start a run and yield each timeline event as it arrives.
 *
 * `signal` aborts the HTTP request; the runtime treats a dropped client as a
 * cancel, and `cancelRun` is the explicit path.
 */
export async function* streamRun(
  request: RuntimeRunRequest,
  signal?: AbortSignal,
): AsyncGenerator<RuntimeStreamEvent> {
  const { AGENT_RUNTIME_URL } = getServerEnv();

  const response = await fetch(`${AGENT_RUNTIME_URL}/runs`, {
    method: 'POST',
    headers: runtimeHeaders({ 'content-type': 'application/json', accept: 'text/event-stream' }),
    body: JSON.stringify(request),
    signal,
  });

  if (!response.ok || !response.body) {
    const detail = await response.text().catch(() => '');
    throw new AgentRuntimeError(
      response.status,
      `Agent runtime rejected the run (${response.status}): ${detail.slice(0, 300)}`,
    );
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;

      // Line endings are normalised on the way in. The runtime serves SSE
      // through sse-starlette, which delimits frames with CRLF, so a parser
      // that only looks for "\n\n" never finds a boundary — it buffers the
      // whole run and yields nothing, silently.
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');

      // SSE frames are separated by a blank line. A frame may straddle
      // chunk boundaries, so only complete frames are consumed.
      let boundary = buffer.indexOf('\n\n');
      while (boundary !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        boundary = buffer.indexOf('\n\n');

        const data = frame
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trim())
          .join('');

        if (!data) continue;

        try {
          yield JSON.parse(data) as RuntimeStreamEvent;
        } catch {
          // A frame we cannot parse is not worth killing the run over.
        }
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** Phase 1: run cancellation. */
export async function cancelRun(runId: string): Promise<boolean> {
  const { AGENT_RUNTIME_URL } = getServerEnv();

  const response = await fetch(`${AGENT_RUNTIME_URL}/runs/${runId}/cancel`, {
    method: 'POST',
    headers: runtimeHeaders(),
  });

  // 404 means the runtime is not executing it - already finished, or this
  // process never started it.
  if (response.status === 404) return false;

  if (!response.ok) {
    throw new AgentRuntimeError(response.status, `Cancel failed (${response.status}).`);
  }

  return true;
}

/**
 * The runtime's tool catalogue (Section 4).
 *
 * Which tools exist is a property of the runtime build, not of the database,
 * so it is fetched rather than stored. `agent_tools` records only the policy
 * an operator attaches to a tool for one agent.
 */
export async function fetchToolCatalog(): Promise<ToolCatalog> {
  const { AGENT_RUNTIME_URL } = getServerEnv();

  const response = await fetch(`${AGENT_RUNTIME_URL}/tools`, { headers: runtimeHeaders() });
  if (!response.ok) {
    throw new AgentRuntimeError(response.status, `Tool catalogue unavailable (${response.status}).`);
  }

  // Validated rather than cast: the runtime is a separate process and could
  // be a different version.
  return toolCatalogSchema.parse(await response.json());
}

/**
 * Ask the runtime what these MCP servers currently offer.
 *
 * Nothing about a server's tools is stored: discovery is live, so a server
 * that gains or loses a tool is reflected immediately.
 */
export async function discoverMcpServers(
  servers: RuntimeMcpServer[],
  useCache = true,
): Promise<RuntimeMcpDiscovery[]> {
  if (servers.length === 0) return [];

  const { AGENT_RUNTIME_URL } = getServerEnv();

  const response = await fetch(`${AGENT_RUNTIME_URL}/mcp/discover`, {
    method: 'POST',
    headers: runtimeHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify({ servers, use_cache: useCache }),
  });

  if (!response.ok) {
    throw new AgentRuntimeError(response.status, `MCP discovery failed (${response.status}).`);
  }

  const payload = (await response.json()) as { servers: RuntimeMcpDiscovery[] };
  return payload.servers;
}

export async function runtimeHealth(): Promise<{ ok: boolean; detail: unknown }> {
  const { AGENT_RUNTIME_URL } = getServerEnv();

  try {
    const response = await fetch(`${AGENT_RUNTIME_URL}/health`);
    return { ok: response.ok, detail: await response.json() };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : 'unreachable' };
  }
}
