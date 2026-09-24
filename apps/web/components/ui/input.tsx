import * as React from 'react';

import { cn } from '@/lib/utils';

/**
 * Shared field styling. Exported because `<select>` and `<textarea>` are plain
 * elements here rather than wrapped primitives — they need to look identical
 * to an Input without pulling in Radix for the sake of it.
 */
export const fieldClasses = [
  'flex w-full rounded-lg border border-input bg-card text-sm text-foreground',
  'shadow-subtle transition-all duration-150 ease-out',
  'placeholder:text-muted-foreground/70',
  'hover:border-border-strong',
  'focus-visible:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/25 focus-visible:ring-offset-0',
  'disabled:cursor-not-allowed disabled:bg-muted disabled:opacity-60',
  'aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-destructive/25',
].join(' ');

const Input = React.forwardRef<HTMLInputElement, React.InputHTMLAttributes<HTMLInputElement>>(
  ({ className, type, ...props }, ref) => (
    <input
      type={type}
      className={cn(fieldClasses, 'h-10 px-3.5', className)}
      ref={ref}
      {...props}
    />
  ),
);
Input.displayName = 'Input';

const Textarea = React.forwardRef<
  HTMLTextAreaElement,
  React.TextareaHTMLAttributes<HTMLTextAreaElement>
>(({ className, ...props }, ref) => (
  <textarea
    className={cn(fieldClasses, 'min-h-20 resize-y px-3.5 py-2.5 leading-relaxed', className)}
    ref={ref}
    {...props}
  />
));
Textarea.displayName = 'Textarea';

/**
 * The chevron is an inline data URI applied through `style` rather than a
 * Tailwind class, for two reasons. `tailwind-merge` treats an arbitrary
 * background-image utility as conflicting with `bg-card` and drops one of
 * them, leaving the select with no affordance; and Tailwind scans raw file
 * text, so writing that utility here — even inside this comment — would
 * compile it into a real rule whose data URI webpack then fails to resolve.
 */
const CHEVRON =
  "url(\"data:image/svg+xml;charset=utf-8,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' fill='none' stroke='%23888' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m4 6 4 4 4-4'/%3E%3C/svg%3E\")";

const Select = React.forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, style, ...props }, ref) => (
    <select
      className={cn(fieldClasses, 'h-10 cursor-pointer appearance-none pl-3.5 pr-9', className)}
      style={{
        backgroundImage: CHEVRON,
        backgroundRepeat: 'no-repeat',
        backgroundPosition: 'right 0.75rem center',
        ...style,
      }}
      ref={ref}
      {...props}
    />
  ),
);
Select.displayName = 'Select';

export { Input, Textarea, Select };
