/**
 * The mark: a stack of layers, for a runtime built in tiers.
 *
 * Lives here rather than in a layout because Next allows a layout to export
 * only its default and a fixed set of config names — anything else fails the
 * generated type check.
 */
export function Wordmark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className ?? 'size-[18px]'} fill="none" aria-hidden>
      <path d="M12 3 4 7.5l8 4.5 8-4.5L12 3Z" fill="currentColor" fillOpacity="0.95" />
      <path
        d="m4 12 8 4.5 8-4.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity="0.6"
      />
      <path
        d="m4 16.5 8 4.5 8-4.5"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeOpacity="0.32"
      />
    </svg>
  );
}
