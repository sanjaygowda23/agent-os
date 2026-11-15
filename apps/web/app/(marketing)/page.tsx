import { ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { CSSProperties } from 'react';

import { LoopScroll } from '@/components/marketing/reveal';
import { PRICE_IN, PRICE_OUT } from '@/components/marketing/run-data';
import { RunStack } from '@/components/marketing/run-stack';
import { SampleTimeline } from '@/components/marketing/sample-timeline';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = {
  title: 'Agents that ask before they act',
  description:
    'A self-hosted workspace for LLM agents. Every step is streamed and priced, and anything that would write waits for your approval.',
};

/**
 * The landing page.
 *
 * One idea carries it: a run is a stack of steps, and a person can stop it.
 * The hero draws that stack and stops it at a write tool until the visitor
 * decides; every section after it is one claim with its proof, in the order
 * someone evaluating the thing would ask: how does it run, where can I say
 * no, what did it cost, what can it touch, what is it made of, how do you
 * know.
 *
 * Every claim is one the repository can back. Tool names and modes come from
 * the runtime's registry, event names from the stream types, the figures from
 * the README's verification table. No invented customers, logos or usage
 * numbers: on a page about accountability, a decorative lie costs the whole
 * argument. The run figures are a sample run and say so.
 */
export default function HomePage() {
  return (
    <>
      <Hero />
      <Loop />
      <Inspect />
      <Approvals />
      <Ledger />
      <Tools />
      <Architecture />
      <Verified />
      <Closing />
    </>
  );
}

/** Stagger for a section's parts: heading, then text, then picture. */
const delay = (ms: number) => ({ ['--d' as string]: `${ms}ms` }) as CSSProperties;

const SHELL = 'mx-auto max-w-[92rem] px-5 sm:px-8';
const SECTION = 'py-24 sm:py-32 lg:py-40';

function Hero() {
  return (
    <section className="ink-field overflow-hidden">
      <div className={`${SHELL} grid gap-x-8 gap-y-6 pb-16 pt-10 sm:pt-16 lg:grid-cols-12 lg:pb-24`}>
        <div className="flex min-w-0 flex-col lg:col-span-7">
          <h1 className="display-1" data-reveal>
            Agents that ask
            <br />
            before they act.
          </h1>

          <p className="mt-8 max-w-xl text-lg leading-relaxed sm:text-xl" data-reveal style={delay(80)}>
            agent-os is a workspace for LLM agents that you host yourself. Every step a run takes is
            streamed and priced, and anything that would write waits for your approval.
          </p>

          <div className="mt-9 flex flex-wrap items-center gap-x-6 gap-y-4" data-reveal style={delay(160)}>
            <Button size="lg" variant="signal" asChild>
              <Link href="/sign-up">
                Create a workspace
                <ArrowRight />
              </Link>
            </Button>
            <Link
              href="/#loop"
              className="inline-flex min-h-11 items-center text-base text-muted-foreground underline-offset-4 transition-colors duration-200 hover:text-foreground hover:underline"
            >
              See how a run executes
            </Link>
          </div>

          <p className="mt-auto hidden max-w-md pt-12 text-base text-muted-foreground lg:block" data-reveal style={delay(240)}>
            The run on the right is paused at a write tool. Approve it or deny it, the same decision
            the console asks of you.
          </p>
        </div>

        <div className="min-w-0 lg:col-span-5">
          <RunStack />
        </div>
      </div>
    </section>
  );
}

const LOOP = [
  ['a message arrives', 'It becomes a queued run for a background worker.', 'run_started'],
  ['build the context', 'System prompt, history, and what memory and retrieval return.', null],
  ['call the model', 'The reply streams out token by token.', 'message_delta'],
  ['did it ask for a tool?', 'The model only proposes. Nothing has happened yet.', 'tool_call'],
  ['check the permission mode', 'Read or write, set by the workspace and never by the prompt.', null],
  ['if gated, wait for a person', 'The run stops until someone approves or denies.', 'approval_requested'],
  ['execute, within a timeout', 'A tool that fails is reported to the model. The run goes on.', 'tool_result'],
  ['call the model again', 'With the result appended, back to the top.', null],
  ['no tool call: that is the answer', 'Every run ends in the open, whichever way it ends.', 'run_completed'],
] as const;

const ENDINGS = [
  ['Answered', 'run_completed', 'The model replied without calling a tool.'],
  ['Paused', 'approval_requested', 'A gated call is waiting on a person.'],
  ['Stopped', 'run_cancelled', 'You cancelled it. It records how far it got.'],
  ['Gave up', 'run_failed', 'It reached its iteration limit, or the provider failed.'],
] as const;

function Loop() {
  return (
    <section id="loop" className={`scroll-mt-16 ${SECTION}`}>
      <div className={`${SHELL} grid gap-x-8 gap-y-14 lg:grid-cols-12`}>
        <div className="lg:col-span-5">
          <h2 className="display-2" data-reveal>
            One loop, top to bottom.
          </h2>
          <p className="mt-7 max-w-md text-lg leading-relaxed" data-reveal style={delay(80)}>
            The execution loop is a single function in the runtime, written directly. There is no
            agent framework underneath it, only an HTTP client to the model and a registry of tools,
            which is why what a run did can be explained instead of guessed at.
          </p>

          <dl className="mt-12 space-y-5" data-reveal style={delay(160)}>
            {ENDINGS.map(([name, event, body]) => (
              <div key={name} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-4">
                <dt className="text-base font-semibold">{name}</dt>
                <dd className="text-base text-muted-foreground">
                  {body} <code className="font-mono text-sm text-foreground">{event}</code>
                </dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="min-w-0 lg:col-span-6 lg:col-start-7" data-reveal style={delay(120)}>
          <ol id="loop-listing" className="rounded-lg bg-card p-2 sm:p-3">
            {LOOP.map(([line, note, event], index) => (
              <li
                key={line}
                className="loop-line flex gap-4 rounded px-3 py-3.5 sm:px-4"
                data-on={index === 0}
              >
                <span className="loop-mark mt-1 h-5 w-1.5 shrink-0 bg-border-strong" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-4">
                    <span className="text-lg font-medium tracking-[-0.01em]">{line}</span>
                    {event ? <code className="font-mono text-sm">{event}</code> : null}
                  </span>
                  <span className="mt-0.5 block text-base text-muted-foreground">{note}</span>
                </span>
              </li>
            ))}
          </ol>
          <LoopScroll targetId="loop-listing" lines={LOOP.length} />
        </div>
      </div>
    </section>
  );
}

const CONTROLS = [
  [
    'Read and write are separate',
    'Every tool declares its mode. One that changes the outside world is marked as such and can be gated.',
  ],
  [
    'A person holds the write steps',
    'A gated call pauses the run. You see the exact arguments, approve or deny, and the decision is recorded.',
  ],
  [
    'Code runs in a container',
    'With CPU, memory, process and network limits. There is no unsandboxed fallback: without Docker the tool fails.',
  ],
  [
    'Egress is constrained',
    'Private address ranges are refused, the browser obeys a domain policy, and files stay in a per-workspace sandbox.',
  ],
  [
    'Workspaces are isolated',
    'Scoping is on every table and checked on every request. A non-member gets a 404, not a 403.',
  ],
  [
    'The model is not trusted',
    'It proposes and the runtime decides. Permissions live in the workspace, never in the prompt.',
  ],
] as const;

/**
 * The console itself, not a picture of it: the run page's timeline component
 * with the hero's run in it. Every row opens.
 */
function Inspect() {
  return (
    <section className={`ink-field ${SECTION}`}>
      <div className={`${SHELL} grid gap-x-8 gap-y-14 lg:grid-cols-12`}>
        <div className="lg:col-span-4">
          <h2 className="display-2" data-reveal>
            Open any step.
          </h2>
          <p className="mt-7 max-w-md text-lg leading-relaxed" data-reveal style={delay(80)}>
            This is the console&rsquo;s own timeline, running the run from the top of the page.
            Click a tool call to see the exact arguments the model sent and the exact result it got
            back, failures included.
          </p>
          <p
            className="mt-5 max-w-md text-base leading-relaxed text-muted-foreground"
            data-reveal
            style={delay(160)}
          >
            Every row is an event the runtime wrote to the database. Join a run late, reload, or
            come back a week later, and it reads the same.
          </p>
        </div>

        <div
          data-ui
          className="min-w-0 rounded-lg bg-card p-3 sm:p-5 lg:col-span-7 lg:col-start-6"
          data-reveal
          style={delay(120)}
        >
          <SampleTimeline />
        </div>
      </div>
    </section>
  );
}

function Approvals() {
  return (
    <section id="approvals" className={`scroll-mt-16 bg-surface ${SECTION}`}>
      <div className={SHELL}>
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-12">
          <h2 className="display-2 lg:col-span-7" data-reveal>
            Nothing writes without you.
          </h2>
          <p className="max-w-md text-lg leading-relaxed lg:col-span-5 lg:pt-3" data-reveal style={delay(80)}>
            An agent that can act on the outside world needs a place where a person can say no. In
            agent-os that place is the approval queue, and the run waits there for as long as it
            takes.
          </p>
        </div>

        <div className="mt-16 grid gap-x-8 gap-y-14 lg:mt-24 lg:grid-cols-12">
          <div className="min-w-0 lg:col-span-5" data-reveal>
            <ApprovalQueue />
          </div>

          <dl className="grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:col-span-6 lg:col-start-7">
            {CONTROLS.map(([title, body], index) => (
              <div key={title} data-reveal style={delay((index % 2) * 80)}>
                <dt className="text-xl font-semibold leading-snug tracking-[-0.015em]">{title}</dt>
                <dd className="mt-2 text-base leading-relaxed text-muted-foreground">{body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

/** The approval queue, in the shape the console renders it. A still, not live. */
function ApprovalQueue() {
  const waiting = [
    {
      tool: 'file_write',
      agent: 'Report writer',
      args: '{ "path": "reports/q3-summary.md", "bytes": 4812 }',
      expires: 'Expires in 14 min',
    },
    {
      tool: 'browser_click',
      agent: 'Researcher',
      args: '{ "selector": "button#export", "url": "docs.example.com" }',
      expires: 'Expires in 9 min',
    },
  ];

  return (
    <div data-ui className="rounded-lg bg-card p-2 text-card-foreground">
      <div className="flex items-baseline justify-between px-3 py-3">
        <p className="text-base font-semibold">Approvals</p>
        <p className="text-sm text-signal">2 runs waiting on you</p>
      </div>

      <ul className="space-y-2">
        {waiting.map((item) => (
          <li key={item.tool} className="rounded bg-background p-4">
            <div className="flex items-baseline justify-between gap-3">
              <p className="text-sm">
                <code className="font-mono font-medium">{item.tool}</code>
                <span className="text-muted-foreground"> · {item.agent}</span>
              </p>
              <p className="shrink-0 text-xs text-muted-foreground">{item.expires}</p>
            </div>
            <pre className="mt-3 overflow-x-auto font-mono text-xs leading-relaxed text-muted-foreground">
              {item.args}
            </pre>
            <div className="mt-4 flex gap-2">
              <span className="inline-flex h-8 items-center rounded-md bg-signal px-3 text-[13px] font-medium text-signal-foreground">
                Approve
              </span>
              <span className="inline-flex h-8 items-center rounded-md bg-secondary px-3 text-[13px] font-medium">
                Deny
              </span>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The sample run from the hero, itemised. Costs are computed, never typed in. */
const RUN = [
  { step: 'model call', who: 'Supervisor', tin: 1840, tout: 212 },
  { step: 'model call', who: 'Researcher', tin: 3120, tout: 488 },
  { step: 'model call', who: 'Analyst', tin: 2960, tout: 401 },
  { step: 'web_search', who: 'Researcher', tin: 0, tout: 0 },
  { step: 'knowledge_search', who: 'Analyst', tin: 0, tout: 0 },
  { step: 'model call', who: 'Supervisor', tin: 9804, tout: 1206 },
  { step: 'create_artifact', who: 'Supervisor', tin: 0, tout: 0 },
  { step: 'model call', who: 'Supervisor', tin: 7512, tout: 563 },
];

function Ledger() {
  const rows = RUN.map((row) => ({ ...row, cost: row.tin * PRICE_IN + row.tout * PRICE_OUT }));
  const tin = rows.reduce((sum, row) => sum + row.tin, 0);
  const tout = rows.reduce((sum, row) => sum + row.tout, 0);
  const cost = rows.reduce((sum, row) => sum + row.cost, 0);
  const number = (n: number) => (n ? n.toLocaleString('en-US') : '');

  return (
    <section id="ledger" className={`ink-field scroll-mt-16 ${SECTION}`}>
      <div className={SHELL}>
        <h2 className="display-2 max-w-5xl" data-reveal>
          Priced to a millionth of a dollar.
        </h2>

        <div className="mt-16 grid gap-x-8 gap-y-12 lg:mt-24 lg:grid-cols-12">
          <div className="lg:col-span-4">
            <p className="display-2 tabular text-signal" data-reveal>
              ${cost.toFixed(6)}
            </p>
            <p className="mt-6 max-w-sm text-lg leading-relaxed" data-reveal style={delay(80)}>
              That is the whole sample run from the top of this page: three agents, eight steps priced one by one,{' '}
              {(tin + tout).toLocaleString('en-US')} tokens.
            </p>
            <p className="mt-5 max-w-sm text-base leading-relaxed text-muted-foreground" data-reveal style={delay(160)}>
              A single call often costs well under a millionth of a dollar, so rounding each one and
              adding them up drifts. The runtime accumulates at full precision and rounds once, when
              the total is written to the run.
            </p>
          </div>

          <div className="min-w-0 overflow-x-auto lg:col-span-7 lg:col-start-6" data-reveal style={delay(120)}>
            <table data-ui className="tabular w-full min-w-[34rem] text-left text-base">
              <caption className="sr-only">
                A sample run, step by step, with tokens and estimated cost
              </caption>
              <thead>
                <tr className="text-sm text-muted-foreground">
                  <th className="pb-4 font-normal">Step</th>
                  <th className="pb-4 font-normal">Agent</th>
                  <th className="pb-4 text-right font-normal">Tokens in</th>
                  <th className="pb-4 text-right font-normal">Tokens out</th>
                  <th className="pb-4 text-right font-normal">Est. cost</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={index} className={index % 2 === 0 ? 'bg-surface' : undefined}>
                    <td className="rounded-l px-3 py-3 font-mono text-sm">{row.step}</td>
                    <td className="py-3 text-muted-foreground">{row.who}</td>
                    <td className="py-3 text-right">{number(row.tin)}</td>
                    <td className="py-3 text-right">{number(row.tout)}</td>
                    <td className="rounded-r px-3 py-3 text-right">
                      {row.cost ? `$${row.cost.toFixed(7)}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="text-lg font-semibold">
                  <td className="px-3 pt-6" colSpan={2}>
                    Run total, rounded once
                  </td>
                  <td className="pt-6 text-right">{number(tin)}</td>
                  <td className="pt-6 text-right">{number(tout)}</td>
                  <td className="px-3 pt-6 text-right text-signal">${cost.toFixed(6)}</td>
                </tr>
              </tfoot>
            </table>
            <p className="mt-6 text-sm text-muted-foreground">
              Sample figures at $0.10 and $0.40 per million tokens in and out. Real runs are priced
              per model from the catalog.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

const READ_TOOLS = [
  ['web_search', 'Search the web'],
  ['url_fetch', 'Fetch a page, public addresses only'],
  ['knowledge_search', 'Retrieve from your uploaded documents'],
  ['file_read', 'Read a file in the workspace sandbox'],
  ['file_list', 'List the sandbox'],
  ['file_search', 'Search inside files'],
  ['calculator', 'Arithmetic, parsed and never evaluated as code'],
  ['data_process', 'Filter and aggregate tabular data'],
  ['browser_open', 'Open a page in Playwright'],
  ['browser_extract', 'Pull text out of the page'],
  ['browser_screenshot', 'Capture what the page shows'],
  ['get_stock_quote', 'Latest price, delayed and marked if stale'],
  ['get_historical_prices', 'Daily candles over a period'],
  ['get_technical_indicators', 'RSI, MACD and averages, computed not guessed'],
  ['get_company_fundamentals', 'Valuation, margins and statements'],
  ['compare_stocks', 'Up to five stocks on the same metrics'],
] as const;

const WRITE_TOOLS = [
  ['file_write', 'Write a file to the sandbox'],
  ['code_execute', 'Run code in a locked-down container'],
  ['create_artifact', 'Produce a report, a CSV or a PDF'],
  ['memory_save', 'Remember a fact for later runs'],
  ['browser_click', 'Click something on a page'],
  ['browser_type', 'Type into a page'],
] as const;

function Tools() {
  return (
    <section id="tools" className={`scroll-mt-16 ${SECTION}`}>
      <div className={SHELL}>
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-12">
          <h2 className="display-2 lg:col-span-7" data-reveal>
            Twenty-two tools, two kinds.
          </h2>
          <p className="max-w-md text-lg leading-relaxed lg:col-span-5 lg:pt-3" data-reveal style={delay(80)}>
            Each one sits behind the same interface, with a permission mode, a timeout and a retry
            policy. Register an MCP server and its tools arrive through that interface too, under
            the same rules and the same audit trail.
          </p>
        </div>

        <div className="mt-16 grid gap-4 lg:mt-24 lg:grid-cols-12">
          <div className="rounded-lg bg-card p-7 sm:p-10 lg:col-span-7" data-reveal>
            <h3 className="text-2xl font-semibold tracking-[-0.02em]">Sixteen that read</h3>
            <p className="mt-2 text-base text-muted-foreground">
              They look, and leave things as they found them. They run without asking.
            </p>
            <ul className="mt-9 grid gap-x-8 gap-y-5 sm:grid-cols-2">
              {READ_TOOLS.map(([name, body]) => (
                <li key={name}>
                  <code className="font-mono text-base font-medium">{name}</code>
                  <span className="mt-0.5 block text-base text-muted-foreground">{body}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="ink-field rounded-lg p-7 dark:bg-card sm:p-10 lg:col-span-5" data-reveal style={delay(120)}>
            <h3 className="text-2xl font-semibold tracking-[-0.02em]">Six that write</h3>
            <p className="mt-2 text-base text-muted-foreground">
              They change something. Any of them can be made to wait for a person.
            </p>
            <ul className="mt-9 space-y-5">
              {WRITE_TOOLS.map(([name, body]) => (
                <li key={name} className="flex gap-4">
                  <span className="mt-2 size-2.5 shrink-0 bg-signal" aria-hidden />
                  <span>
                    <code className="font-mono text-base font-medium">{name}</code>
                    <span className="mt-0.5 block text-base text-muted-foreground">{body}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}

const LAYERS = [
  ['Browser', 'Next.js, React Query, a live event stream'],
  ['Control plane', 'Node.js and Fastify, Better Auth, workspace scoping'],
  ['Queue', 'Redis and BullMQ: every run is a background job'],
  ['Worker', 'Picks up runs, schedules and approvals that resume'],
  ['Agent runtime', 'Python and FastAPI: the loop, the registry, memory'],
  ['Tools', 'A Docker sandbox, Playwright, MCP servers'],
  ['Data', 'PostgreSQL with pgvector: runs, events, embeddings'],
] as const;

function Architecture() {
  return (
    <section id="architecture" className={`scroll-mt-16 bg-surface ${SECTION}`}>
      <div className={`${SHELL} grid gap-x-8 gap-y-14 lg:grid-cols-12`}>
        <div className="lg:col-span-6 lg:col-start-1 lg:row-start-1">
          {/*
            A cross-section, drawn as what it is: seven layers a message falls
            through. Each band is a tone step darker than the one above; the
            squares are messages on their way down.
          */}
          <ol className="relative overflow-hidden rounded-lg" data-reveal>
            {LAYERS.map(([name, body], index) => (
              <li
                key={name}
                className="grid grid-cols-[minmax(0,10rem)_minmax(0,1fr)] gap-x-6 px-6 py-5 sm:px-8 sm:py-6"
                style={{ backgroundColor: `hsl(var(--foreground) / ${0.04 + index * 0.035})` }}
              >
                <span className="text-lg font-semibold tracking-[-0.01em]">{name}</span>
                <span className="text-base text-muted-foreground">{body}</span>
              </li>
            ))}
            {[0, 1.9, 3.7].map((start, index) => (
              <span
                key={start}
                className="packet absolute top-0 size-2.5 bg-signal"
                style={
                  {
                    right: `${1.5 + index * 1.4}rem`,
                    '--d': `${start}s`,
                    '--travel': '34rem',
                  } as CSSProperties
                }
                aria-hidden
              />
            ))}
          </ol>
        </div>

        <div className="lg:col-span-5 lg:col-start-8 lg:row-start-1">
          <h2 className="display-2" data-reveal>
            No framework in the middle.
          </h2>
          <p className="mt-7 text-lg leading-relaxed" data-reveal style={delay(80)}>
            Seven layers, each doing one job, and a message passes through all of them on its way to
            a tool and back. Models are reached through OpenRouter, Groq or Google, chosen per
            model, so one run can mix them.
          </p>
          <p className="mt-5 text-base leading-relaxed text-muted-foreground" data-reveal style={delay(160)}>
            Every choice that was not obvious is written down as a decision record in the
            repository, with the alternative that was turned down.
          </p>
        </div>
      </div>
    </section>
  );
}

const FIGURES = [
  ['330', 'runtime tests, with no network and no database'],
  ['46', 'API tests, against PostgreSQL and a live runtime'],
  ['18', 'architecture decisions, written down'],
  ['15', 'tables, every row scoped to a workspace'],
] as const;

function Verified() {
  return (
    <section className={SECTION}>
      <div className={SHELL}>
        <div className="grid gap-x-8 gap-y-6 lg:grid-cols-12">
          <h2 className="display-2 lg:col-span-7" data-reveal>
            Checked, not claimed.
          </h2>
          <p className="max-w-md text-lg leading-relaxed lg:col-span-5 lg:pt-3" data-reveal style={delay(80)}>
            The numbers on this page come from the repository, and you can run every one of them
            yourself. What has not been verified is listed there too: deployment to the hosted
            targets, and object storage on Cloudflare R2.
          </p>
        </div>

        <dl className="mt-16 grid grid-cols-2 gap-x-8 gap-y-12 lg:mt-24 lg:grid-cols-4">
          {FIGURES.map(([value, label], index) => (
            <div key={label} data-reveal style={delay(index * 70)}>
              <dt className="display-1 tabular">{value}</dt>
              <dd className="mt-4 max-w-[15rem] text-base text-muted-foreground">{label}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Closing() {
  return (
    <section className="bg-signal text-signal-foreground">
      {/* Equal space above and below, and the two columns centred on each
          other, so the band never shows a strip of empty orange. */}
      <div className={`${SHELL} grid items-center gap-x-8 gap-y-10 py-20 sm:py-24 lg:grid-cols-12`}>
        <h2 className="display-2 lg:col-span-8" data-reveal>
          Send your first agent a message.
        </h2>
        <div className="lg:col-span-4 lg:pt-3" data-reveal style={delay(100)}>
          <p className="text-lg leading-relaxed">
            A workspace, an agent and a first supervised run take about a minute. It runs on free
            model tiers.
          </p>
          <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4">
            <Link
              href="/sign-up"
              className="inline-flex h-11 items-center gap-2 rounded-md bg-[hsl(150_9%_8%)] px-6 text-[15px] font-medium text-[hsl(80_12%_94%)] transition-transform duration-200 ease-out hover:-translate-y-0.5 active:translate-y-0"
            >
              Create a workspace
              <ArrowRight className="size-4" aria-hidden />
            </Link>
            <Link href="/about" className="inline-flex min-h-11 items-center text-base underline underline-offset-4">
              Read how it is built
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
