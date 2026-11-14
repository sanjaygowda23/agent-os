'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * A number that rolls to its new value instead of jumping to it.
 *
 * Used where a figure changes because something happened (a step landed, a
 * run finished), so the change itself is visible. Eases out over `ms`, starts
 * from whatever is on screen, and skips the roll entirely for readers who
 * asked for less motion.
 */
export function useRolling(target: number, ms = 900, from = 0) {
  const [value, setValue] = useState(from);
  const shown = useRef(from);

  useEffect(() => {
    const start = shown.current;
    if (start === target) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      shown.current = target;
      setValue(target);
      return;
    }

    let frame = 0;
    const began = performance.now();
    const step = (time: number) => {
      const t = Math.min(1, (time - began) / ms);
      const eased = 1 - Math.pow(1 - t, 3);
      shown.current = start + (target - start) * eased;
      setValue(shown.current);
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [target, ms]);

  return value;
}
