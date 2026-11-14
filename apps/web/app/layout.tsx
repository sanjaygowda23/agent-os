import type { Metadata, Viewport } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans } from 'next/font/google';
import type { ReactNode } from 'react';

import { Providers } from '@/components/providers';

import './globals.css';

/**
 * IBM Plex Sans for the interface, Plex Mono for anything the machine produced:
 * tool names, model ids, run ids, JSON. One engineering family in two cuts. The
 * split tells a reader at a glance which strings they can copy into a shell,
 * and the shared skeleton keeps a mixed line from looking like two documents.
 *
 * Both are self-hosted by next/font, so there is no render-blocking request to
 * a font CDN and no layout shift when they land.
 */
const sans = IBM_Plex_Sans({
  subsets: ['latin'],
  weight: ['400', '500', '600'],
  display: 'swap',
  variable: '--font-sans',
});

const mono = IBM_Plex_Mono({
  subsets: ['latin'],
  weight: ['400', '500'],
  display: 'swap',
  variable: '--font-mono',
});

/*
 * Link previews need absolute URLs, so the preview image is resolved against
 * the site's public address. Set NEXT_PUBLIC_SITE_URL when deploying; the
 * fallback is only right for local development.
 */
const SITE_URL = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: 'agent-os',
    template: '%s · agent-os',
  },
  description:
    'Build autonomous agents, give them tools and knowledge, and watch every run as it happens.',
  openGraph: {
    type: 'website',
    siteName: 'agent-os',
    title: 'agent-os: agents that ask before they act',
    description:
      'A self-hosted workspace for LLM agents. Every step is streamed and priced, and anything that would write waits for your approval.',
  },
  twitter: { card: 'summary_large_image' },
};

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f2f3f0' },
    { media: '(prefers-color-scheme: dark)', color: '#0f1211' },
  ],
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        {/*
          Applies the stored theme before first paint. Doing this in an effect
          would flash the light theme at a dark-mode user on every navigation,
          which is the one bug people notice immediately.
        */}
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('agent-os.theme');var d=window.matchMedia('(prefers-color-scheme: dark)').matches;if(t==='dark'||(!t&&d))document.documentElement.classList.add('dark');}catch(e){}document.documentElement.classList.add('js');})();`,
          }}
        />
      </head>
      <body className={`${sans.variable} ${mono.variable} min-h-screen font-sans antialiased`}>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
