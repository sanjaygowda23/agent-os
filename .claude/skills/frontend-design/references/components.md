# Components

## What exists

### Primitives — `components/ui/`

| File | Exports | Notes |
|---|---|---|
| `button.tsx` | `Button`, `buttonVariants` | `cva`; variants `default`, `destructive`, `outline`, `secondary`, `ghost`, `link`; sizes `default`, `sm`, `lg`, `icon`. `asChild` renders through a Radix `Slot`, which is how you get a link that looks like a button. |
| `card.tsx` | `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter` | `CardTitle` is an `h3`. Padding is `p-6` on header and content; dense cards override with `className="pb-3"`. |
| `input.tsx` | `Input` | `h-9`, bordered, `focus-visible:ring-ring`. |
| `label.tsx` | `Label` | Radix label. Always pair `htmlFor` with the control's `id` — the Playwright drivers and screen readers both depend on it. |

That is the whole library. Four files.

### Composed components — `components/`

| File | What it is |
|---|---|
| `sidebar.tsx` | The fixed ten-entry nav from roadmap Section 12. Entries are a `NavItem[]` constant; an unbuilt entry renders disabled with its build step, so the shell stays honest instead of offering dead links. |
| `workspace-switcher.tsx` | The `<select>` in the header, bound to the Zustand store. |
| `run-timeline.tsx` | The execution timeline and tool inspector. Folds raw `run_events` into `TimelineEntry` rows, pairing each `tool_call` with its `tool_result` so the inspector can show input and output together. Icons are chosen by `kind`. |
| `agent-chat.tsx` | The chat composer plus live run streaming. |
| `agent-tools-tab.tsx` | Assign a tool to an agent, with timeout, attempts and the approval toggle. |
| `agent-memory-tab.tsx` | Long-term and episodic memory browser. |
| `approval-queue.tsx` | Human-in-the-loop approvals. |
| `workflow-builder.tsx` | React Flow canvas. The one full-bleed surface in the app. |
| `providers.tsx` | React Query client provider. |

## Adding a component

**First ask whether you need one.** Most UI here is raw Tailwind inside a
`Card`. A one-off panel does not deserve a file.

### If it is a page-specific piece

Keep it in the page file as a small function component below the default export.
`app/(app)/agents/[agentId]/page.tsx` does this with `RunsTab` and `SettingsTab`.
Move it to `components/` once a second page needs it.

### If it belongs in `components/`

Client component, one job, props typed with an interface. Take data as props
rather than calling hooks inside, unless the component is the natural owner of
that query — `run-timeline.tsx` takes `events`, while `agent-tools-tab.tsx`
owns its own mutation because nothing else needs it.

### If it is genuinely a new primitive

Only when the same markup appears in three or more places. Match the shape
exactly:

```tsx
import * as React from 'react';
import { cn } from '@/lib/utils';

const Thing = React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn('base classes here', className)} {...props} />
  ),
);
Thing.displayName = 'Thing';

export { Thing };
```

`cn` (`lib/utils.ts`) is `clsx` + `tailwind-merge`, so a caller's `className`
genuinely overrides rather than fighting the base classes. Forwarding the ref
and spreading `...props` is what keeps these usable with Radix and with plain
DOM attributes.

Prefer copying the real shadcn/ui source for that primitive over inventing one —
the four already here are unmodified shadcn, and keeping that true means the next
one can be pulled in the same way.

## Recurring patterns

### Inline badge

```tsx
<span className="rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
  assigned
</span>
```

`text-[10px]` for a tag inside a dense row, `text-xs` with `px-2 py-1` for a
status pill that sits next to a heading. Both are in use; pick by density, not
by preference.

### Row that links somewhere

```tsx
<Link
  href={`/things/${thing.id}`}
  className="flex items-center justify-between rounded-md border px-4 py-3 transition-colors hover:bg-accent"
>
```

The whole row is the hit target. Do not put a "View" button at the end of a row
that is already a link — the existing rows end with a muted `Open` label, which
reads as an affordance without being a second control.

### Expandable detail

`run-timeline.tsx` and `agent-tools-tab.tsx` both use local `useState` and a
`ChevronRight` that rotates. There is no accordion primitive and you do not need
one for two rows.

### Monospace for identifiers

Tool names, model ids and run ids are `font-mono text-sm` (or `text-xs`). Prose
never is.
