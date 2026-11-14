import { ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';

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
 *
 * Laid out on the landing page's grid: each section's heading on the left,
 * its argument on the right, so the page reads as a set of answers to the
 * questions in the headings.
 */
export default function AboutPage() {
  return (
    <>
      <section className={`${SHELL} grid gap-x-8 gap-y-8 pb-20 pt-16 sm:pt-24 lg:grid-cols-12 lg:pb-28`}>
        <h1 className="display-2 lg:col-span-7" data-reveal>
          A runtime first, and a UI built around its events.
        </h1>
        <p
          className="max-w-md text-lg leading-relaxed lg:col-span-4 lg:col-start-9 lg:pt-3"
          data-reveal
          style={delay(80)}
        >
          agent-os is an agent workspace: create autonomous agents, connect tools and integrations,
          upload knowledge, run multi-step tasks, delegate to sub-agents, schedule automations, and
          inspect execution in real time.
        </p>
      </section>

      <Section title="The principle it is built on." surface>
        <blockquote className="text-2xl font-medium leading-snug tracking-[-0.015em] sm:text-[28px]">
          The model decides, the runtime executes, tools interact with the outside world, memory
          provides context, policies control what is allowed, and workers handle long-running
          execution.
        </blockquote>
        <P>
          That sentence settles most of the architecture. The model is never trusted to enforce
          anything: it proposes, and the runtime decides whether the proposal is allowed. A tool is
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

      <Section title="No agent framework.">
        <P>
          The execution loop is written directly: a readable function that assembles context, calls
          the model, executes the tool calls it asks for, feeds the results back, and stops when the
          model stops asking. No LangChain, CrewAI or AutoGen in the middle.
        </P>
        <P>
          The tradeoff is deliberate. A framework would have saved some of the initial work and then
          charged interest on every question that starts with &ldquo;why did it do that?&rdquo;,
          the questions this product exists to answer. Reading a few hundred lines is cheaper than
          reverse-engineering somebody else&rsquo;s abstraction under pressure.
        </P>
        <P>
          The same reasoning applies to the model layer. Each model in the catalogue names the
          gateway that serves it, so one run can use OpenRouter, Groq or Google without the process
          being pinned to any of them, and a multi-agent run can mix them.
        </P>
      </Section>

      <section className="ink-field py-24 sm:py-32">
        <div className={`${SHELL} grid gap-x-8 gap-y-10 lg:grid-cols-12`}>
          <div className="lg:col-span-4">
            <h2 className="display-2" data-reveal>
              Where the work went.
            </h2>
          </div>
          <div className="space-y-6 lg:col-span-7 lg:col-start-6" data-reveal style={delay(80)}>
            <P>
              Nine build steps, in order: foundation, agent runtime, tools, memory and retrieval,
              MCP, multi-agent, browser automation, production-like features, then the interface.
              Each one was finished and verified before the next began, which is why the UI could be
              built around real execution events rather than mock data.
            </P>
            <P>
              The decision records are the part worth reading. Where the specification was silent
              (which ORM, where the file sandbox lives, how code execution is isolated, why
              delegation is modelled as a tool) the choice and its alternatives are written down
              next to the code.
            </P>
          </div>

          <dl className="grid grid-cols-2 gap-x-8 gap-y-12 pt-10 lg:col-span-12 lg:grid-cols-4">
            {FACTS.map(([value, label], index) => (
              <div key={label} data-reveal style={delay(index * 70)}>
                <dt className="display-1 tabular">{value}</dt>
                <dd className="mt-4 max-w-[15rem] text-base text-muted-foreground">{label}</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      <Section title="What is deliberately missing.">
        <P>
          Artifacts are written to a local per-workspace sandbox rather than object storage. The
          deployment targets are configured but unexercised. There is no billing, no team
          invitations beyond adding an existing user, and no rate limiting.
        </P>
        <P>
          These are stated rather than hidden because the alternative, a page implying otherwise,
          is the kind of thing that makes everything else on it suspect.
        </P>
      </Section>

      <section className="bg-signal text-signal-foreground">
        <div className={`${SHELL} grid gap-x-8 gap-y-8 py-24 sm:py-28 lg:grid-cols-12`}>
          <h2 className="display-2 lg:col-span-7" data-reveal>
            Read the source.
          </h2>
          <div className="lg:col-span-4 lg:col-start-9 lg:pt-3" data-reveal style={delay(100)}>
            <p className="text-lg leading-relaxed">
              The architecture notes, the runtime walkthrough, the security model and every decision
              record are in the repository.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-x-6 gap-y-4">
              <a
                href={REPO}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-11 items-center gap-2 rounded-md bg-[hsl(150_9%_8%)] px-6 text-[15px] font-medium text-[hsl(80_12%_94%)] transition-transform duration-200 ease-out hover:-translate-y-0.5 active:translate-y-0"
              >
                View on GitHub
                <ArrowRight className="size-4" aria-hidden />
              </a>
              <Link href="/sign-up" className="inline-flex min-h-11 items-center text-base underline underline-offset-4">
                Create a workspace
              </Link>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}

const SHELL = 'mx-auto max-w-[92rem] px-5 sm:px-8';

const FACTS = [
  ['15', 'database tables, multi-tenant on every row'],
  ['330', 'agent runtime tests'],
  ['46', 'API tests, against a real database'],
  ['18', 'architecture decision records'],
] as const;

const delay = (ms: number) => ({ ['--d' as string]: `${ms}ms` }) as CSSProperties;

function Section({
  title,
  children,
  surface,
}: {
  title: string;
  children: ReactNode;
  surface?: boolean;
}) {
  return (
    <section className={`py-24 sm:py-32 ${surface ? 'bg-surface' : ''}`}>
      <div className={`${SHELL} grid gap-x-8 gap-y-10 lg:grid-cols-12`}>
        <h2 className="display-2 lg:col-span-4" data-reveal>
          {title}
        </h2>
        <div className="space-y-6 lg:col-span-7 lg:col-start-6" data-reveal style={delay(80)}>
          {children}
        </div>
      </div>
    </section>
  );
}

function P({ children }: { children: ReactNode }) {
  return <p className="max-w-2xl text-lg leading-relaxed">{children}</p>;
}
