import { ArrowRight, Github } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';

import { Button } from '@/components/ui/button';

export const metadata: Metadata = {
  title: 'About',
  description:
    'What agent-os is, why it is built the way it is, and what is deliberately left out.',
};

const REPO = 'https://github.com/sanjaygowda23/agent-os';

/**
 * About.
 *
 * Written as an engineering account rather than a company story, because that
 * is what is true: there is no company, and inventing founders or customers to
 * fill the page would make every other claim on the site worth less.
 */
export default function AboutPage() {
  return (
    <>
      <section className="relative overflow-hidden border-b border-border">
        <div className="aurora opacity-50" aria-hidden />
        <div className="relative mx-auto max-w-3xl px-5 pb-16 pt-20">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
            About
          </p>
          <h1 className="mt-3 text-[40px] font-semibold leading-[1.1] tracking-[-0.032em]">
            A runtime first, and a UI built around its events.
          </h1>
          <p className="mt-5 text-[17px] leading-relaxed text-muted-foreground">
            agent-os is an AI agent workspace: create autonomous agents, connect tools and
            integrations, upload knowledge, run multi-step tasks, delegate to sub-agents, schedule
            automations, and inspect execution in real time.
          </p>
        </div>
      </section>

      <Section title="The principle it is built on" eyebrow="Why">
        <Quote>
          The model decides, the runtime executes, tools interact with the outside world, memory
          provides context, policies control what is allowed, and workers handle long-running
          execution.
        </Quote>
        <P>
          That sentence settles most of the architecture. The model is never trusted to enforce
          anything — it proposes, and the runtime decides whether the proposal is allowed. A tool is
          not a function the model can call so much as a capability the workspace has granted, with
          a permission mode, a timeout and a retry policy attached.
        </P>
        <P>
          It also explains the shape of the interface. Every row in the execution timeline is an
          event the runtime actually emitted, read back from the database. Nothing on that page is
          derived, inferred or reconstructed for display, which is what makes it trustworthy when a
          run goes wrong.
        </P>
      </Section>

      <Section title="No agent framework" eyebrow="How" surface>
        <P>
          The execution loop is written directly — a readable function that assembles context, calls
          the model, executes the tool calls it asks for, feeds the results back, and stops when the
          model stops asking. No LangChain, CrewAI or AutoGen in the middle.
        </P>
        <P>
          The tradeoff is deliberate. A framework would have saved some of the initial work and then
          charged interest on every question that starts with &ldquo;why did it do that?&rdquo; —
          the questions this product exists to answer. Reading a few hundred lines is cheaper than
          reverse-engineering somebody else&rsquo;s abstraction under pressure.
        </P>
        <P>
          The same reasoning applies to the model layer. Each model in the catalogue names the
          gateway that serves it, so one run can use OpenRouter, Groq or Google without the process
          being pinned to any of them, and a multi-agent run can mix them.
        </P>
      </Section>

      <Section title="Where the work went" eyebrow="Scope">
        <P>
          Nine build steps, in order: foundation, agent runtime, tools, memory and retrieval, MCP,
          multi-agent, browser automation, production-like features, then the interface. Each one
          was finished and verified before the next began, which is why the UI could be built around
          real execution events rather than mock data.
        </P>
        <Facts
          items={[
            ['15', 'database tables, multi-tenant on every row'],
            ['264', 'agent runtime tests'],
            ['33', 'API tests, against a real database'],
            ['17', 'architecture decision records'],
          ]}
        />
        <P>
          The decision records are the part worth reading. Where the specification was silent —
          which ORM, where the file sandbox lives, how code execution is isolated, why delegation is
          modelled as a tool — the choice and its alternatives are written down next to the code.
        </P>
      </Section>

      <Section title="What is deliberately missing" eyebrow="Honesty" surface>
        <P>
          Artifacts are written to a local per-workspace sandbox rather than object storage. The
          deployment targets are configured but unexercised. There is no billing, no team
          invitations beyond adding an existing user, and no rate limiting.
        </P>
        <P>
          These are stated rather than hidden because the alternative — a page implying otherwise —
          is the kind of thing that makes everything else on it suspect.
        </P>
      </Section>

      <section className="border-t border-border">
        <div className="mx-auto max-w-3xl px-5 py-16">
          <h2 className="text-[24px] font-semibold tracking-[-0.022em]">Read the source</h2>
          <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
            The architecture notes, the runtime walkthrough, the security model and every decision
            record are in the repository.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Button asChild>
              <a href={REPO} target="_blank" rel="noreferrer">
                <Github />
                View on GitHub
              </a>
            </Button>
            <Button variant="outline" asChild>
              <Link href="/sign-up">
                Try it
                <ArrowRight />
              </Link>
            </Button>
          </div>
        </div>
      </section>
    </>
  );
}

function Section({
  eyebrow,
  title,
  children,
  surface,
}: {
  eyebrow: string;
  title: string;
  children: React.ReactNode;
  surface?: boolean;
}) {
  return (
    <section className={`border-b border-border ${surface ? 'bg-surface' : ''}`}>
      <div className="mx-auto max-w-3xl px-5 py-16">
        <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
          {eyebrow}
        </p>
        <h2 className="mt-3 text-[26px] font-semibold leading-tight tracking-[-0.024em]">
          {title}
        </h2>
        <div className="mt-6 space-y-5">{children}</div>
      </div>
    </section>
  );
}

function P({ children }: { children: React.ReactNode }) {
  return <p className="text-[15px] leading-[1.75] text-muted-foreground">{children}</p>;
}

function Quote({ children }: { children: React.ReactNode }) {
  return (
    <blockquote className="border-l-2 border-primary pl-5 text-[17px] font-medium leading-relaxed text-foreground">
      {children}
    </blockquote>
  );
}

function Facts({ items }: { items: [string, string][] }) {
  return (
    <dl className="grid grid-cols-2 gap-3 pt-1 sm:grid-cols-4">
      {items.map(([value, label]) => (
        <div
          key={label}
          className="rounded-xl border border-border bg-card px-4 py-3 shadow-subtle"
        >
          <dt className="tabular text-2xl font-semibold tracking-[-0.02em]">{value}</dt>
          <dd className="mt-1 text-xs leading-relaxed text-muted-foreground">{label}</dd>
        </div>
      ))}
    </dl>
  );
}
