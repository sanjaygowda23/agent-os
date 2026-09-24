'use client';

import { ErrorPanel } from '@/components/error-panel';

/**
 * Catches a throw inside any console page. The sidebar and header live in the
 * layout above this, so they stay mounted and usable.
 */
export default function AppError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorPanel {...props} homeHref="/overview" />;
}
