'use client';

import { useRolling } from '@/lib/use-rolling';

/**
 * Renders a figure such as `1,204`, `$0.003672` or `37` so that it rolls to
 * new values. Anything that is not a single number passes through untouched,
 * so a Stat can hand it whatever it was given.
 */
export function Rolling({ value }: { value: string | number }) {
  const text = String(value);
  const match = /^(\D*?)(-?[\d,]*\.?\d+)(\D*)$/.exec(text);
  if (!match) return <>{text}</>;

  const [, prefix, digits, suffix] = match;
  return <RollingNumber prefix={prefix!} digits={digits!} suffix={suffix!} />;
}

function RollingNumber({
  prefix,
  digits,
  suffix,
}: {
  prefix: string;
  digits: string;
  suffix: string;
}) {
  const target = Number(digits.replace(/,/g, ''));
  const decimals = digits.includes('.') ? digits.split('.')[1]!.length : 0;
  const grouped = digits.includes(',');
  const shown = useRolling(target, 900);

  const formatted = grouped
    ? shown.toLocaleString('en-US', {
        minimumFractionDigits: decimals,
        maximumFractionDigits: decimals,
      })
    : shown.toFixed(decimals);

  return (
    <>
      {prefix}
      {formatted}
      {suffix}
    </>
  );
}
