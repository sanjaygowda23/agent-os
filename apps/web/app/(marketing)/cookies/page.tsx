import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Cookies',
  description: 'Exactly what agent-os stores in your browser, and why.',
};

/**
 * What the app stores in the browser. Each row is something the code actually
 * sets: the session cookie comes from Better Auth, and the three local-storage
 * keys are the only ones the web app writes. If a row is added to the code, it
 * is added here.
 */
const STORED = [
  {
    name: 'Session cookie',
    where: 'Cookie, set when you sign in',
    why: 'Keeps you signed in. Without it every page would ask for your password. Removed when you sign out.',
  },
  {
    name: 'agent-os.theme',
    where: 'Local storage',
    why: 'Remembers whether you chose the light or the dark theme, so the page does not flash the wrong one.',
  },
  {
    name: 'Selected workspace',
    where: 'Local storage',
    why: 'Remembers which workspace you were last working in. It never leaves your browser.',
  },
  {
    name: 'agent-os.cookies',
    where: 'Local storage',
    why: 'Remembers that you have seen the cookie notice, so it is not shown again.',
  },
];

export default function CookiesPage() {
  return (
    <section className="mx-auto max-w-[92rem] px-5 pb-20 pt-16 sm:px-8 sm:pb-24 sm:pt-24">
      <div className="grid gap-x-8 gap-y-12 lg:grid-cols-12">
        <div className="lg:col-span-5">
          <h1 className="display-2" data-reveal>
            What this site stores.
          </h1>
          <p
            className="mt-7 max-w-md text-lg leading-relaxed"
            data-reveal
            style={{ ['--d' as string]: '80ms' }}
          >
            Four things, all of them needed for the app to work. There is no analytics, no
            advertising and no third-party script, so there is nothing to opt in to or out of.
          </p>
          <p
            className="mt-5 max-w-md text-base leading-relaxed text-muted-foreground"
            data-reveal
            style={{ ['--d' as string]: '160ms' }}
          >
            If you host agent-os yourself, all of it stays between your browser and your own server.
          </p>
        </div>

        <dl
          className="space-y-2 lg:col-span-6 lg:col-start-7"
          data-reveal
          style={{ ['--d' as string]: '120ms' }}
        >
          {STORED.map((item) => (
            <div key={item.name} className="rounded-lg bg-card p-6">
              <dt className="flex flex-wrap items-baseline justify-between gap-x-4">
                <span className="text-lg font-semibold">{item.name}</span>
                <span className="text-sm text-muted-foreground">{item.where}</span>
              </dt>
              <dd className="mt-2 text-base leading-relaxed text-muted-foreground">{item.why}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}
