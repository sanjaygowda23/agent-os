import Link from 'next/link';
import type { ReactNode } from 'react';

import { CookieNotice } from '@/components/cookie-notice';
import { Reveal, SmoothAnchors } from '@/components/marketing/reveal';
import { ThemeToggle } from '@/components/theme-toggle';
import { Button } from '@/components/ui/button';
import { Wordmark } from '@/components/wordmark';

/**
 * The signed-out, public shell.
 *
 * Its own route group, so it shares the design tokens with the console but
 * none of its chrome. The console's chrome is built for someone who is already
 * working; this is built for someone deciding whether to.
 *
 * The bar is a plain one: the name, the page's own sections, one action. It
 * sits in the graphite field in both themes so it reads as one piece with the
 * hero beneath it rather than as a strip of chrome laid over a page.
 */

const NAV = [
  { href: '/#loop', label: 'The loop' },
  { href: '/#approvals', label: 'Approvals' },
  { href: '/#ledger', label: 'Ledger' },
  { href: '/#tools', label: 'Tools' },
  { href: '/about', label: 'About' },
];

const REPO = 'https://github.com/sanjaygowda23/agent-os';

const FOOTER = [
  { label: 'About', href: '/about' },
  { label: 'Contact', href: '/contact' },
  { label: 'Cookies', href: '/cookies' },
  { label: 'Sign in', href: '/sign-in' },
];

export default function MarketingLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="ink-field sticky top-0 z-50">
        <div className="mx-auto flex h-16 max-w-[92rem] items-center justify-between gap-6 px-5 sm:px-8">
          {/* -my/py: a 44px tap target without changing the bar's height. */}
          <Link href="/" className="-my-2.5 flex items-center gap-2.5 py-2.5">
            <Wordmark className="size-5 text-signal" />
            <span className="text-base font-semibold tracking-[-0.02em]">agent-os</span>
          </Link>

          <nav className="hidden items-center gap-7 lg:flex" aria-label="Main">
            {NAV.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="text-sm text-muted-foreground transition-colors duration-200 hover:text-foreground"
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <Button variant="ghost" size="sm" asChild className="hidden sm:inline-flex">
              <Link href="/sign-in">Sign in</Link>
            </Button>
            <Button size="sm" asChild>
              <Link href="/sign-up">Create a workspace</Link>
            </Button>
          </div>
        </div>
      </header>

      <main className="flex-1">{children}</main>

      {/*
        The close: the name comes back at the full width of the page. It is the
        last thing on every public page, so it does the job a sitemap footer
        pretends to do, which is to say where you are.
      */}
      <footer className="ink-field overflow-hidden">
        <div className="mx-auto max-w-[92rem] px-5 pt-20 sm:px-8 sm:pt-28">
          <div className="grid gap-10 md:grid-cols-12">
            <p className="max-w-md text-lg leading-snug md:col-span-6" data-reveal>
              An agent workspace you host yourself. The model decides, the runtime executes, and a
              person holds the steps that write.
            </p>

            <nav
              aria-label="Footer"
              className="md:col-span-3 md:col-start-8"
              data-reveal
              style={{ ['--d' as string]: '80ms' }}
            >
              <ul className="space-y-2.5">
                {FOOTER.map((link) => (
                  <li key={link.href}>
                    <Link
                      href={link.href}
                      className="text-base text-muted-foreground transition-colors duration-200 hover:text-foreground"
                    >
                      {link.label}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>

            <div className="md:col-span-2" data-reveal style={{ ['--d' as string]: '160ms' }}>
              <a
                href={REPO}
                target="_blank"
                rel="noreferrer"
                className="text-base text-muted-foreground transition-colors duration-200 hover:text-foreground"
              >
                Source on GitHub
              </a>
              <p className="mt-2.5 text-base text-muted-foreground">
                © {new Date().getFullYear()} agent-os
              </p>
            </div>
          </div>

          {/* The g's tail hangs below the line box; the padding is its room. */}
          <div className="display-name-frame mt-16 pb-[6vw] sm:pb-[5vw]">
            <p className="display-name select-none text-foreground" aria-hidden>
              agent-os
            </p>
          </div>
        </div>
      </footer>

      <Reveal />
      <SmoothAnchors />
      <CookieNotice />
    </div>
  );
}
