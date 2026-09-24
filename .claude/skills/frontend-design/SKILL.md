---
name: frontend-design
description: Frontend design and UI/UX work in the agent-os web app (apps/web — Next.js App Router, Tailwind, shadcn/ui, React Query, Zustand). Use this whenever you are adding or changing a page, a component, a form, a badge, an empty or loading state, navigation, styling, colors, spacing, motion, or anything a user sees — including when the request sounds purely functional ("add a delete button", "show the token count", "wire up the schedules page"), because those all land in the same conventions. Also use it when reviewing UI code, when a page looks inconsistent with the rest of the app, or when deciding whether something needs a new primitive. Read it before writing the first line of JSX.
---

# Frontend design in agent-os

`apps/web` is an operations console, not a marketing site. Somebody uses it to
find out what an autonomous agent did, why, what it cost, and whether to let it
continue. That intent drives everything below: **precise, dense, legible, calm
under live data**. If a change makes the app more expressive but harder to scan
during a run, it is the wrong change.

The look is instrument panel, not consumer app: a cool near-neutral ground, one
indigo accent for interaction, and saturated colour reserved for meaning
(running, done, failed, waiting on you). Depth and translucency belong to
**chrome and overlays** — the sidebar, the header, popovers, the approval card.
They are deliberately kept off dense data rows, where a translucent row over
another row costs legibility and buys nothing.

## Before you write anything

Find the page closest to what you are building and read it. The codebase is
repetitive on purpose, so the fastest correct move is to copy a skeleton:

| You are building | Read first |
|---|---|
| A list of things | `app/(app)/conversations/page.tsx` |
| A list plus a create form | `app/(app)/agents/page.tsx` |
| A list with metrics and filters | `app/(app)/runs/page.tsx` |
| A detail page with tabs | `app/(app)/agents/[agentId]/page.tsx` |
| Something that streams live | `components/agent-chat.tsx` + `lib/run-stream.ts` |
| An event or activity feed | `components/run-timeline.tsx` |
| A full-bleed canvas | `components/workflow-builder.tsx` |

## The page recipe

Every page under `app/(app)/` is a client component in a centered column. The
shell — sidebar, workspace switcher, theme toggle, sign-out, scrolling `<main>`
— lives in `app/(app)/layout.tsx`. Do not rebuild it or add a second scroll
container.

```tsx
'use client';

export default function ThingsPage() {
  const { data: things, isLoading } = useThings();

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <PageHeader
        eyebrow="Operate"
        title="Things"
        description="One sentence saying what this is and where it came from."
        actions={<Button><Plus />New thing</Button>}
      />

      {/* optional: <Stat /> strip, then filters, then the list */}
    </div>
  );
}
```

- `PageHeader` always. Never hand-roll `<h1>` — the sizes and tracking drifted
  across fourteen pages before it existed. The `eyebrow` is the sidebar group
  the page belongs to (Build / Operate / Workspace).
- `max-w-4xl` for lists, `max-w-5xl` when rows carry many metrics,
  `max-w-3xl` for forms and reading.
- `space-y-6` between sections, `space-y-2.5` between rows.
- Lead with the numbers a person arrived for. `Stat` in a
  `grid-cols-2 sm:grid-cols-4` is the pattern; see `runs/page.tsx`.

## Four states, every time

Any view backed by a request has four outcomes, and all four have components:

```tsx
if (!workspaceId) return <EmptyState icon={Bot} title="Select a workspace first" description="…" />;
if (isError)      return <ErrorState error={error} />;
if (isLoading)    return <ListSkeleton rows={3} />;
if (!things?.length) return <EmptyState icon={Bot} title="No things yet" description="…" action={…} />;
```

Never hand-write `<p className="text-sm text-muted-foreground">Loading…</p>`
again. A skeleton shaped like the list beats a word, an empty state with an icon
and a next action beats a sentence, and `ErrorState` has `role="alert"` so the
failure is actually announced.

An empty state earns an `action` when the user can fix it from here, and a
second sentence when they cannot guess the next step.

## Components

`components/ui/`:

| File | Exports |
|---|---|
| `button.tsx` | `Button` — variants `default`, `destructive`, `outline`, `secondary`, `ghost`, `subtle`, `link`; sizes incl. `icon`, `icon-sm`; **`loading`** swaps in a spinner |
| `card.tsx` | `Card` (`default`, `raised`, `interactive`, `accent`), header/title/description/content/footer |
| `input.tsx` | `Input`, `Textarea`, `Select`, and the shared `fieldClasses` |
| `label.tsx` | `Label`, `FieldHint`, `FieldError` |
| `badge.tsx` | `Badge`, **`StatusBadge`**, `statusTone`, `statusLabel` |
| `page-header.tsx` | `PageHeader`, `Stat` |
| `states.tsx` | `Skeleton`, `ListSkeleton`, `EmptyState`, `ErrorState` |

**Use `StatusBadge` for every status.** It owns one map covering runs,
documents, integrations, approvals and tasks, and pulses on its own for states
in motion. Four pages each kept a private `STATUS_STYLES` copy before it
existed and they had already drifted.

**Use `Select` and `Textarea`, not raw elements.** They carry the field styling
and the custom chevron.

Add a new primitive only when the same markup appears in three or more places,
and match the shape: `React.forwardRef`, `cn()` merging an incoming
`className`, `cva` for variants. Icons are `lucide-react`, sized with `size-4`
inline and `size-3.5` in dense rows.

## Colour

Use the semantic tokens: `background`, `foreground`, `surface`, `card`,
`muted[-foreground]`, `accent`, `border[-strong]`, `primary[-subtle|-muted]`,
and the state families `success`, `warning`, `destructive`, `info` — each with
`-subtle` for fills and `-foreground` for text on solid. They are HSL triples in
`app/globals.css`, mapped in `tailwind.config.ts`.

**A raw hex or a bare Tailwind palette colour (`bg-emerald-100`, `text-blue-600`)
in a component is a bug.** It will be wrong in one of the two themes. Both
themes must be checked; the toggle is in the header and the class is applied
before first paint by an inline script in `app/layout.tsx`.

Utility classes in `globals.css`: `.glass` (chrome only), `.surface-raised`,
`.aurora` and `.grid-field` (auth and first-run only), `.pulse-dot` (live
states), `.animate-in-up` (list entrance), `.tabular` (**any** number that
updates, so it does not jitter).

## Motion

150–250ms, `ease-out`, and it must mean something: hover lift on a row you can
click, a press scale on a button, a stagger on a list arriving, a pulse only on
something genuinely in flight. Stagger with
`style={{ animationDelay: `${Math.min(index, 8) * 40}ms` }}` — capped, or row
thirty animates in next week.

`prefers-reduced-motion` is honoured globally in `globals.css`. Nothing may
carry information that is lost when motion stops.

## Data

Server state is React Query, client state is Zustand, and anything the API owns
is never mirrored into a store. Every page is workspace-scoped and the id must
appear in the query key, in `enabled`, and in the header — see
`references/data-flow.md`, which also covers forms, the SSE streaming path and
the traps in both.

## Verifying a change

- `npx --yes pnpm@9.12.0 --filter @agent-os/web typecheck`
- **Never run `next build` while `next dev` is serving.** They share `.next`;
  the build overwrites what the dev server is reading and every route 404s.
- Look at it. A page that typechecks can still be an empty box. Drive it in a
  real browser and read the screenshot — `references/verifying.md` has a working
  Playwright driver, including how to seed dark mode before first paint.
- Check both themes and a 390px viewport whenever you touch colour or layout.

## Writing style

Prettier: single quotes, semicolons, trailing commas, 100 columns, 2-space
indent. Comments explain *why*, cite the roadmap section when the requirement
comes from there, and are prose — `components/run-timeline.tsx` and
`app/globals.css` are the register to match. Do not narrate what the code says.

One trap worth knowing: **Tailwind scans raw file text, including comments.**
Writing an arbitrary class like a background-image utility inside a comment
compiles it into a real rule, and a data URI in one will break the webpack
build with `Can't resolve './...'`.

## Reference files

- `references/components.md` — the primitives, the composed components, and
  when to add a new one
- `references/data-flow.md` — React Query, workspace scoping, forms, SSE
- `references/verifying.md` — typechecking and driving the app in a browser
