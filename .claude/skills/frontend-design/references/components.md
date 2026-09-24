# Components

## What exists

### Primitives — `components/ui/`

| File | Exports | Notes |
|---|---|---|
| `button.tsx` | `Button`, `buttonVariants` | `cva`; variants `default`, `destructive`, `outline`, `secondary`, `ghost`, `subtle`, `link`; sizes `default`, `sm`, `lg`, `icon`, `icon-sm`. `loading` swaps the leading icon for a spinner and sets `aria-busy` — preferred over changing the label, which resizes the button mid-click. `asChild` renders through a Radix `Slot` (and skips the spinner, since Slot takes exactly one child). |
| `card.tsx` | `Card`, `CardHeader`, `CardTitle`, `CardDescription`, `CardContent`, `CardFooter`, `cardVariants` | Variants: `default` (outlined, barely lifted), `raised` (floating), `interactive` (flat until hovered — a list of twenty should not look like twenty floating objects), `accent` (needs attention without shouting). Padding is `p-5`. |
| `input.tsx` | `Input`, `Textarea`, `Select`, `fieldClasses` | One shared field style. `Select` draws its chevron through `style`, not a class — see the comment in the file for why. |
| `label.tsx` | `Label`, `FieldHint`, `FieldError` | `FieldError` carries `role="alert"`. Always pair `htmlFor` with the control's `id`; the Playwright drivers and screen readers both depend on it. |
| `badge.tsx` | `Badge`, `StatusBadge`, `statusTone`, `statusLabel`, `badgeVariants` | Tones `neutral`, `success`, `warning`, `danger`, `info`, `brand`, `outline`. `StatusBadge` maps a raw status string to a tone and pulses for states in motion. |
| `page-header.tsx` | `PageHeader`, `Stat` | Eyebrow, title, description, actions. `Stat` is the labelled number in the metric strips. |
| `states.tsx` | `Skeleton`, `ListSkeleton`, `EmptyState`, `ErrorState` | The four request outcomes. |

### Composed components — `components/`

| File | What it is |
|---|---|
| `sidebar.tsx` | The fixed ten-entry nav from roadmap Section 12, grouped Build / Operate / Workspace. Ten flat items is a list you re-scan every time; three groups is a shape you learn once. An unbuilt entry renders disabled with its build step, so the shell stays honest instead of offering dead links. |
| `workspace-switcher.tsx` | A hand-rolled popover in the header, bound to the Zustand store. The workspace is the tenant boundary, so it gets a real control rather than a form field; keyboard and outside-click handling are explicit. |
| `run-timeline.tsx` | The execution timeline and tool inspector. Folds raw `run_events` into `TimelineEntry` rows, pairing each `tool_call` with its `tool_result` so the inspector can show input and output together. Icons are chosen by `kind`. |
| `agent-chat.tsx` | The chat composer plus live run streaming. |
| `agent-tools-tab.tsx` | Assign a tool to an agent, with timeout, attempts and the approval toggle. |
| `agent-memory-tab.tsx` | Long-term and episodic memory browser. |
| `approval-queue.tsx` | Human-in-the-loop approvals. |
| `workflow-builder.tsx` | React Flow canvas. The one full-bleed surface in the app. |
| `providers.tsx` | React Query client provider. |
| `theme-toggle.tsx` | Light/dark. Reads the class the inline script in `app/layout.tsx` already applied; it never decides the theme on mount, which is what causes a flash. |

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

Use `Badge` (or `StatusBadge` for anything that is a status). Do not hand-roll
a `<span>` with colour classes — that is exactly the drift these replaced.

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
