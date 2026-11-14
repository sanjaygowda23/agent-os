import type { ReactNode } from 'react';

/**
 * A template remounts on every navigation (a layout does not), which is what
 * lets each new page rise in. The header and footer live in the layout, so
 * they stay still while only the page itself moves.
 */
export default function MarketingTemplate({ children }: { children: ReactNode }) {
  return <div className="page-in">{children}</div>;
}
