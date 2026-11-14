/**
 * "just now", "4m ago", "3h ago", "2d ago".
 *
 * Coarse on purpose: it labels a glance at a list, not a log line. Anywhere
 * the exact moment matters (the run timeline) shows the clock time instead.
 */
export function ago(date: Date | string | number, now = Date.now()) {
  const seconds = Math.max(0, Math.round((now - new Date(date).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return `${days}d ago`;
}
