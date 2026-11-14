import type { ReactNode } from 'react';

/**
 * Remounts on every navigation inside the console, so each page rises in
 * while the sidebar and header (in the layout) stay put.
 */
export default function AppTemplate({ children }: { children: ReactNode }) {
  return <div className="page-in">{children}</div>;
}
