import { Github } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { Wordmark } from '@/components/wordmark';

/**
 * The signed-out, public shell.
 *
 * Its own route group, so it shares the design tokens with the console but
 * none of its chrome. The console's chrome is built for someone who is already
 * working; this is built for someone deciding whether to.
 */

const NAV = [
  { href: '/', label: 'Platform' },
  { href: '/about', label: 'About' },
  { href: '/contact', label: 'Contact' },
];

const REPO = 'https://github.com/sanjaygowda23/agent-os';

const FOOTER = [
  {
    heading: 'Platform',
    links: [
      { label: 'Overview', href: '/' },
      { label: 'Capabilities', href: '/#capabilities' },
      { label: 'Governance', href: '/#governance' },
      { label: 'Architecture', href: '/#architecture' },
    ],
  },
  {
    heading: 'Company',
    links: [
      { label: 'About', href: '/about' },
      { label: 'Contact', href: '/contact' },
      { label: 'Source code', href: REPO, external: true },
    ],
  },
  {
    heading: 'Get started',
    links: [
      { label: 'Create an account', href: '/sign-up' },
      { label: 'Sign in', href: '/sign-in' },
    ],
  },
];

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="glass sticky top-0 z-50 border-b border-border">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-5">
          <Link href="/" className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground shadow-glow">
              <Wordmark />
            </span>
            <span className="text-[15px] font-semibold tracking-[-0.02em]">agent-os</span>
          </Link>

          <nav className="hidden items-center gap-1 sm:flex" aria-label="Main">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="rounded-lg px-3 py-1.5 text-[13px] font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-2">
            <ThemeToggle />
            <Button variant="ghost" size="icon-sm" asChild>
              <a href={REPO} target="_blank" rel="noreferrer" aria-label="Source on GitHub">
                <Github />
              </a>
            </Button>
            <Button variant="ghost" size="sm" asChild className="hidden sm:inline-flex">
              <Link href="/sign-in">Sign in</Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/sign-up">Get started</Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-border bg-surface">
        <div className="mx-auto max-w-6xl px-5 py-14">
          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]">
            <div>
              <div className="flex items-center gap-2.5">
                <span className="grid size-8 place-items-center rounded-lg bg-primary text-primary-foreground">
                  <Wordmark />
                </span>
                <span className="text-[15px] font-semibold tracking-[-0.02em]">agent-os</span>
              </div>
              <p className="mt-4 max-w-xs text-sm leading-relaxed text-muted-foreground">
                The operations layer for autonomous agents: run them, govern them, and account for
                every step they take.
              </p>
            </div>

            {FOOTER.map((column) => (
              <nav key={column.heading} aria-label={column.heading}>
                <h3 className="text-[11px] font-semibold uppercase tracking-[0.12em] text-foreground">
                  {column.heading}
                </h3>
                <ul className="mt-4 space-y-2.5">
                  {column.links.map((link) => (
                    <li key={link.label}>
                      {'external' in link && link.external ? (
                        <a
                          href={link.href}
                          target="_blank"
                          rel="noreferrer"
                          className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                        >
                          {link.label}
                        </a>
                      ) : (
                        <Link
                          href={link.href}
                          className="text-sm text-muted-foreground transition-colors hover:text-foreground"
                        >
                          {link.label}
                        </Link>
                      )}
                    </li>
                  ))}
                </ul>
              </nav>
            ))}
          </div>

          <div className="mt-12 flex flex-col gap-3 border-t border-border pt-6 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              © {new Date().getFullYear()} agent-os. Built to the specification in{' '}
              <em>Agentic Application — Interview Project Roadmap</em>.
            </p>
            <p className="text-xs text-muted-foreground">
              Multi-tenant by default · Human approval on destructive actions
            </p>
          </div>
        </div>
      </footer>
    </div>
  );
}
