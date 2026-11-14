import type { Metadata } from 'next';
import type { ReactNode } from 'react';

/** The page itself is a client component and cannot export metadata, so its title lives here. */
export const metadata: Metadata = { title: 'Create an account' };

export default function SignUpLayout({ children }: { children: ReactNode }) {
  return children;
}
