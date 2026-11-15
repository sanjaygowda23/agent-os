import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * An estimated cost, short enough to read at a glance.
 *
 * Runs cost fractions of a cent, so two decimals would show every one as
 * $0.00, and the six the API stores is a number nobody reads. Four decimals
 * below a dollar keeps a column aligned; the run's own page still shows the
 * exact figure.
 */
export function formatCost(value: number | string) {
  const cost = Number(value);
  if (!Number.isFinite(cost) || cost === 0) return '$0.00';
  if (cost < 0.0001) return '<$0.0001';
  return `$${cost.toFixed(cost < 1 ? 4 : 2)}`;
}
