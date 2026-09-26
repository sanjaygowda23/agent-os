import {
  Activity,
  ArrowRight,
  Building2,
  Check,
  CircleDot,
  Container,
  Database,
  FileText,
  FlaskConical,
  Gauge,
  Globe,
  KeyRound,
  Layers,
  LineChart,
  Lock,
  Play,
  Plug,
  Scale,
  ShieldQuestion,
  Split,
  Users,
  Wrench,
} from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export const metadata: Metadata = {
  title: 'The operations layer for autonomous agents',
  description:
    'Run autonomous agents with tools, knowledge and budgets. Govern every step with approvals and policy, and account for every token spent.',
};

/**
 * The landing page.
 *
 * Every claim is one the repository can back: capabilities map to the eight
 * build phases, the governance points to the Section 7 security model, the
 * stack to the Section 8 table, and the figures to the README's verification
 * table. No invented customers, logos, testimonials or usage numbers — on a
 * page selling auditability, a decorative lie undermines the entire argument.
 */
export default function HomePage() {
  return (
    <>
      <Hero />
      <Proof />
      <Lifecycle />
      <Capabilities />
      <Governance />
      <Observability />
      <Architecture />
      <Audience />
      <Closing />
    </>
  );
}

function Hero() {
  return (
    <section className="relative overflow-hidden border-b border-border">
      <div className="aurora" aria-hidden />
      <div className="grid-field absolute inset-0" aria-hidden />

      <div className="relative mx-auto max-w-6xl px-5 pb-20 pt-20 sm:pt-28">
        <div className="mx-auto max-w-3xl text-center">
          <Badge tone="brand" className="animate-fade-in">
            <CircleDot className="size-3" aria-hidden />
            The model decides · the runtime executes
          </Badge>

          <h1 className="animate-slide-up mt-6 text-[40px] font-semibold leading-[1.08] tracking-[-0.035em] sm:text-[58px]">
            The operations layer for
            <br />
            autonomous agents.
          </h1>

          <p className="animate-slide-up mx-auto mt-6 max-w-xl text-[17px] leading-relaxed text-muted-foreground">
            Give an agent tools, knowledge and a budget. Govern every action it takes with policy
            and human approval, and account for every token it spends — down to the fraction of a
            cent.
          </p>

          <div className="animate-slide-up mt-9 flex flex-wrap items-center justify-center gap-3">
            <Button size="lg" asChild>
              <Link href="/sign-up">
                Start building
                <ArrowRight />
              </Link>
            </Button>
            <Button size="lg" variant="outline" asChild>
              <Link href="/contact">Talk to us</Link>
            </Button>
          </div>

          <p className="mt-5 text-xs text-muted-foreground">
            Self-hostable · Runs on free model tiers · No credit card
          </p>
        </div>

        <TimelinePreview />
      </div>
    </section>
  );
}

/**
 * A still of the real execution timeline.
 *
 * Built from markup rather than a screenshot: it stays sharp at any width,
 * follows the theme, and cannot go stale when the real timeline changes.
 */
function TimelinePreview() {
  const rows = [
    {
      icon: Play,
      tone: 'muted',
      title: 'Run started',
      detail: 'openai/gpt-oss-120b',
      at: '20:29:55',
    },
    {
      icon: CircleDot,
      tone: 'muted',
      title: 'Calling the model',
      detail: 'Step 1',
      at: '20:29:55',
    },
    {
      icon: Users,
      tone: 'info',
      title: 'Delegating to 2 agents in parallel',
      detail: 'Research · Analyst',
      at: '20:29:56',
    },
    {
      icon: Wrench,
      tone: 'brand',
      title: 'web_search',
      detail: '412ms',
      at: '20:29:57',
      mono: true,
    },
    {
      icon: ShieldQuestion,
      tone: 'warning',
      title: 'Waiting for approval: create_artifact',
      detail: 'paused',
      at: '20:29:58',
    },
    {
      icon: Check,
      tone: 'success',
      title: 'Completed',
      detail: '6 steps · 28,104 tokens · est. $0.004',
      at: '20:30:12',
    },
  ] as const;

  const TONES: Record<string, string> = {
    muted: 'border-border bg-muted text-muted-foreground',
    info: 'border-info/25 bg-info-subtle text-info',
    brand: 'border-primary/20 bg-primary-subtle text-primary',
    warning: 'border-warning/25 bg-warning-subtle text-warning',
    success: 'border-success/25 bg-success-subtle text-success',
  };

  return (
    <div className="animate-slide-up relative mx-auto mt-16 max-w-2xl">
      <div className="surface-raised overflow-hidden">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="size-2.5 rounded-full bg-border-strong" aria-hidden />
            <span className="size-2.5 rounded-full bg-border-strong" aria-hidden />
            <span className="size-2.5 rounded-full bg-border-strong" aria-hidden />
          </div>
          <span className="text-xs font-medium text-muted-foreground">Execution timeline</span>
          <span className="flex items-center gap-1.5 text-xs font-medium text-info">
            <span className="pulse-dot size-1.5 rounded-full bg-current" aria-hidden />
            Live
          </span>
        </div>

        <ol className="relative p-4">
          <span className="absolute bottom-8 left-[31px] top-8 w-px bg-border" aria-hidden />
          {rows.map((row) => {
            const Icon = row.icon;
            return (
              <li key={row.title} className="relative flex gap-3 py-1.5">
                <span
                  className={`relative z-10 grid size-8 shrink-0 place-items-center rounded-full border bg-card ${TONES[row.tone]}`}
                >
                  <Icon className="size-[15px]" aria-hidden />
                </span>
                <span className="min-w-0 flex-1 pt-1">
                  <span className="flex items-baseline justify-between gap-3">
                    <span
                      className={`truncate text-sm ${'mono' in row && row.mono ? 'font-mono font-medium' : ''}`}
                    >
                      {row.title}
                    </span>
                    <span className="tabular shrink-0 text-[10px] text-muted-foreground/70">
                      {row.at}
                    </span>
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {row.detail}
                  </span>
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}

/**
 * The trust band.
 *
 * Where a commercial site would put customer logos, this puts the things that
 * are actually true and checkable. It is a stronger signal to the audience
 * this is built for, and it does not require anyone to have used it yet.
 */
function Proof() {
  const facts = [
    ['9', 'build phases, each verified before the next'],
    ['15', 'tables, multi-tenant on every row'],
    ['297', 'automated tests across runtime and API'],
    ['17', 'architecture decisions, written down'],
  ];

  return (
    <section className="border-b border-border bg-surface">
      <div className="mx-auto max-w-6xl px-5 py-10">
        <dl className="grid grid-cols-2 gap-8 lg:grid-cols-4">
          {facts.map(([value, label]) => (
            <div key={label}>
              <dt className="tabular text-[30px] font-semibold leading-none tracking-[-0.03em] text-primary">
                {value}
              </dt>
              <dd className="mt-2 text-xs leading-relaxed text-muted-foreground">{label}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Lifecycle() {
  const steps = [
    {
      n: '01',
      icon: Layers,
      title: 'Define the agent',
      body: 'A system prompt, a model and an explicit set of tools. Assign a role — supervisor, researcher, coder, analyst, reviewer — or compose your own.',
    },
    {
      n: '02',
      icon: Database,
      title: 'Ground it in your context',
      body: 'Upload PDFs, documents and spreadsheets. They are extracted, chunked, embedded and retrievable by the agent through a single tool.',
    },
    {
      n: '03',
      icon: Activity,
      title: 'Run it under supervision',
      body: 'Plans, tool calls, delegations, approvals and cost stream into a live timeline. Open any step to see exactly what was sent and returned.',
    },
  ];

  return (
    <section className="border-b border-border">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead
          eyebrow="Lifecycle"
          title="From definition to accountable execution"
          lead="The same three steps whether the agent answers one question or runs unattended on a schedule."
        />

        <div className="mt-14 grid gap-px overflow-hidden rounded-xl border border-border bg-border md:grid-cols-3">
          {steps.map(({ n, icon: Icon, title, body }) => (
            <div key={n} className="bg-card p-7">
              <div className="flex items-center justify-between">
                <span className="grid size-9 place-items-center rounded-lg bg-primary-subtle text-primary">
                  <Icon className="size-[18px]" aria-hidden />
                </span>
                <span className="tabular text-[13px] font-semibold text-muted-foreground/60">
                  {n}
                </span>
              </div>
              <h3 className="mt-5 text-[17px] font-semibold tracking-[-0.015em]">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Capabilities() {
  const items = [
    {
      icon: Wrench,
      title: 'Tools with enforced limits',
      body: 'Search, fetch, files, calculation, data processing and code execution — each behind a permission mode, a timeout and a retry policy.',
    },
    {
      icon: Database,
      title: 'Retrieval over your documents',
      body: 'PDF, DOCX, TXT, Markdown and CSV embedded into pgvector, plus long-term and episodic memory carried between runs.',
    },
    {
      icon: Split,
      title: 'Multi-agent delegation',
      body: 'A supervisor decomposes a task across sub-agents, executes them in parallel and reconciles what they report back.',
    },
    {
      icon: Plug,
      title: 'MCP, discovered at run time',
      body: 'Register an MCP server and its tools reach your agents through the same interface, permissions and audit trail as native ones.',
    },
    {
      icon: Globe,
      title: 'Browser automation',
      body: 'Playwright open, click, type, extract and screenshot, constrained by a domain allowlist and a private-address policy.',
    },
    {
      icon: FileText,
      title: 'Artifacts and scheduling',
      body: 'Reports, CSVs and PDFs produced by a run, retained in the workspace. Queue work in the background or on a cron.',
    },
  ];

  return (
    <section id="capabilities" className="scroll-mt-20 border-b border-border bg-surface">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead
          eyebrow="Capabilities"
          title="Everything an agent needs to finish the work"
          lead="Eight delivered build phases, from the execution loop through to the workflow builder."
        />

        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map(({ icon: Icon, title, body }) => (
            <div
              key={title}
              className="group rounded-xl border border-border bg-card p-6 shadow-subtle transition-all duration-150 ease-out hover:-translate-y-0.5 hover:border-border-strong hover:shadow-elevated"
            >
              <span className="grid size-9 place-items-center rounded-lg bg-primary-subtle text-primary transition-transform duration-150 ease-out group-hover:scale-105">
                <Icon className="size-[18px]" aria-hidden />
              </span>
              <h3 className="mt-5 text-[15px] font-semibold tracking-[-0.012em]">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Governance() {
  const controls = [
    {
      icon: Scale,
      title: 'Read and write are separated',
      body: 'Every tool declares its mode. A tool that changes the outside world is marked as such and can be gated.',
    },
    {
      icon: ShieldQuestion,
      title: 'Humans hold the destructive steps',
      body: 'A gated call pauses the run. The operator sees the exact arguments, approves or denies, and the decision is recorded.',
    },
    {
      icon: Container,
      title: 'Code runs isolated',
      body: 'Execution happens in a container with CPU, memory, process and network limits. There is no unsandboxed fallback.',
    },
    {
      icon: Lock,
      title: 'Egress is constrained',
      body: 'Private address ranges are refused, the browser obeys a domain policy, and files stay inside a per-workspace sandbox.',
    },
    {
      icon: Building2,
      title: 'Tenants are isolated',
      body: 'Workspace scoping is on every table and enforced on every request. A non-member gets a 404, not a 403.',
    },
    {
      icon: KeyRound,
      title: 'Nothing is trusted from the model',
      body: 'The model proposes; the runtime decides. Permissions live in the workspace, never in the prompt.',
    },
  ];

  return (
    <section id="governance" className="scroll-mt-20 border-b border-border">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead
          eyebrow="Governance"
          title="Autonomy with a hand on the brake"
          lead="An agent that can act on the outside world needs a place where a person can say no. This is that place."
        />

        <div className="mt-14 grid gap-12 lg:grid-cols-[minmax(0,1fr)_24rem]">
          <ul className="grid gap-x-8 gap-y-7 sm:grid-cols-2">
            {controls.map(({ icon: Icon, title, body }) => (
              <li key={title} className="flex gap-3.5">
                <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg border border-border bg-card text-primary shadow-subtle">
                  <Icon className="size-4" aria-hidden />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold">{title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-muted-foreground">{body}</p>
                </div>
              </li>
            ))}
          </ul>

          <ApprovalPreview />
        </div>
      </div>
    </section>
  );
}

/** A still of the approval card, in the shape the product actually renders. */
function ApprovalPreview() {
  return (
    <div className="h-fit overflow-hidden rounded-xl border border-warning/30 bg-warning-subtle shadow-elevated">
      <div className="flex items-start gap-3 px-4 pt-4">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg border border-warning/30 bg-card text-warning">
          <ShieldQuestion className="size-[18px]" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold">
            <code className="font-mono">create_artifact</code> is waiting for approval
          </p>
          <p className="mt-0.5 text-xs text-warning">The run is paused. Expires 20:44:58.</p>
        </div>
      </div>

      <div className="px-4 pt-3">
        <p className="text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          Arguments
        </p>
        <pre className="mt-1.5 overflow-x-auto rounded-lg border border-border bg-card p-3 font-mono text-xs leading-relaxed">
          {`{
  "kind": "pdf",
  "name": "market-summary.pdf",
  "title": "Agent frameworks, Q3"
}`}
        </pre>
      </div>

      <div className="mt-3 flex items-center gap-2 border-t border-warning/20 bg-card/50 px-4 py-3">
        <div className="h-9 flex-1 rounded-lg border border-input bg-card px-3.5 py-2 text-sm text-muted-foreground/70">
          Reason (optional)
        </div>
        <span className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[13px] font-medium text-primary-foreground">
          <Check className="size-3.5" aria-hidden />
          Approve
        </span>
      </div>
    </div>
  );
}

function Observability() {
  const points = [
    [
      'Every event is durable',
      'The timeline is read back from the database, not reconstructed for display. Join a run late, reload, or review it a week later.',
    ],
    [
      'Cost is tracked per run',
      'Prompt and completion tokens, priced per model, accumulated at full precision and rounded once.',
    ],
    [
      'Tool calls are inspectable',
      'Open any step to see the exact arguments sent and the exact result returned, including failures.',
    ],
  ];

  return (
    <section className="border-b border-border bg-surface">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <div className="grid gap-12 lg:grid-cols-[22rem_minmax(0,1fr)]">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
              Observability
            </p>
            <h2 className="mt-3 text-[32px] font-semibold leading-tight tracking-[-0.028em]">
              Answer &ldquo;why did it do that?&rdquo;
            </h2>
            <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">
              The hard part of running agents is not getting them to act. It is explaining, after
              the fact, exactly what they did and why.
            </p>
            <div className="mt-7 flex flex-wrap gap-4">
              <Metric icon={Gauge} label="Live streaming" value="SSE" />
              <Metric icon={LineChart} label="Per-run cost" value="6 dp" />
            </div>
          </div>

          <dl className="grid gap-px overflow-hidden rounded-xl border border-border bg-border">
            {points.map(([title, body]) => (
              <div key={title} className="bg-card p-6">
                <dt className="text-[15px] font-semibold tracking-[-0.012em]">{title}</dt>
                <dd className="mt-1.5 text-sm leading-relaxed text-muted-foreground">{body}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </section>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Gauge;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-2.5 shadow-subtle">
      <span className="grid size-8 place-items-center rounded-lg bg-primary-subtle text-primary">
        <Icon className="size-4" aria-hidden />
      </span>
      <span>
        <span className="block text-[10px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
          {label}
        </span>
        <span className="block text-sm font-semibold">{value}</span>
      </span>
    </div>
  );
}

function Architecture() {
  const layers = [
    ['Frontend', 'Next.js · TypeScript · Tailwind · shadcn/ui'],
    ['Client state', 'React Query · Zustand · React Flow'],
    ['Control plane', 'Node.js · Fastify · Better Auth'],
    ['Agent runtime', 'Python · FastAPI'],
    ['Data', 'PostgreSQL · pgvector'],
    ['Queue', 'Redis · BullMQ'],
    ['Automation', 'Playwright · MCP SDK · Docker'],
    ['Models', 'OpenRouter · Groq · Google, routed per model'],
  ];

  return (
    <section id="architecture" className="scroll-mt-20 border-b border-border">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead
          eyebrow="Architecture"
          title="No agent framework in the middle"
          lead="The execution loop is a readable function, not a graph of abstractions. That is why its behaviour can be explained rather than guessed at."
        />

        <dl className="mt-14 grid gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
          {layers.map(([layer, tech]) => (
            <div key={layer} className="bg-card px-5 py-5">
              <dt className="text-[11px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
                {layer}
              </dt>
              <dd className="mt-1.5 text-sm font-medium leading-relaxed">{tech}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

function Audience() {
  const cases = [
    {
      icon: FlaskConical,
      title: 'Research and synthesis',
      body: 'Search, read and reconcile sources across a set of documents, then produce a report as a downloadable artifact.',
    },
    {
      icon: Activity,
      title: 'Recurring operations',
      body: 'Schedule an agent to run on a cron, in the background, with approvals on anything that writes.',
    },
    {
      icon: Users,
      title: 'Internal knowledge work',
      body: 'Ground an agent in your own documents so answers come from your material rather than the model’s recollection.',
    },
  ];

  return (
    <section className="border-b border-border bg-surface">
      <div className="mx-auto max-w-6xl px-5 py-20">
        <SectionHead
          eyebrow="Use cases"
          title="Built for teams who have to answer for the output"
        />

        <div className="mt-14 grid gap-4 md:grid-cols-3">
          {cases.map(({ icon: Icon, title, body }) => (
            <div key={title} className="rounded-xl border border-border bg-card p-6 shadow-subtle">
              <span className="grid size-9 place-items-center rounded-lg bg-primary-subtle text-primary">
                <Icon className="size-[18px]" aria-hidden />
              </span>
              <h3 className="mt-5 text-[15px] font-semibold tracking-[-0.012em]">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{body}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

function Closing() {
  return (
    <section className="relative overflow-hidden">
      <div className="aurora opacity-60" aria-hidden />
      <div className="relative mx-auto max-w-3xl px-5 py-24 text-center">
        <h2 className="text-[34px] font-semibold leading-tight tracking-[-0.03em]">
          Build one agent and send it a message.
        </h2>
        <p className="mx-auto mt-4 max-w-md text-[15px] leading-relaxed text-muted-foreground">
          A workspace, an agent and a first supervised run take about a minute.
        </p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <Button size="lg" asChild>
            <Link href="/sign-up">
              Get started
              <ArrowRight />
            </Link>
          </Button>
          <Button size="lg" variant="outline" asChild>
            <Link href="/about">Read the architecture</Link>
          </Button>
        </div>
      </div>
    </section>
  );
}

function SectionHead({ eyebrow, title, lead }: { eyebrow: string; title: string; lead?: string }) {
  return (
    <div className="max-w-2xl">
      <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
        {eyebrow}
      </p>
      <h2 className="mt-3 text-[32px] font-semibold leading-tight tracking-[-0.028em]">{title}</h2>
      {lead ? (
        <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">{lead}</p>
      ) : null}
    </div>
  );
}
