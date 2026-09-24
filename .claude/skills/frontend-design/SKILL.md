---
name: frontend-design
description: Frontend design and UI/UX work in the agent-os web app (apps/web — Next.js App Router, Tailwind, shadcn/ui, React Query, Zustand). Use this whenever you are adding or changing a page, a component, a form, a badge, an empty or loading state, navigation, styling, colors, spacing, or anything a user sees — including when the request sounds purely functional ("add a delete button", "show the token count", "wire up the schedules page"), because those all land in the same conventions. Also use it when reviewing UI code, when a page looks inconsistent with the rest of the app, or when deciding whether something needs a new shadcn primitive. Read it before writing the first line of JSX.
---

# Frontend design in agent-os

`apps/web` is a control plane for agent runs, not a marketing site. Somebody uses
it to see what an agent did, why it did it, and what it cost. That intent drives
every convention below: **plain, dense, legible, and unsurprising**. If a change
makes the app more expressive but harder to scan, it is the wrong change.

The UI has no brand color. It is shadcn/ui's default neutral palette with one
accent per semantic meaning (green ran, red failed, amber waiting, blue active).
Resist the urge to add a house style — the restraint is deliberate, and it is
what lets a timeline of thirty events stay readable.

## Before you write anything

Find the page closest to what you are building and read it. The codebase is
small and extremely repetitive on purpose, so the fastest correct move is almost
always to copy an existing page's skeleton:

| You are building | Read first |
|---|---|
| A list of things | `app/(app)/tools/page.tsx` |
| A list plus a create form | `app/(app)/agents/page.tsx` |
| A detail page with tabs | `app/(app)/agents/[agentId]/page.tsx` |
| Something that streams live | `components/agent-chat.tsx` + `lib/run-stream.ts` |
| Rows with status badges | `app/(app)/runs/page.tsx` |
| A full-bleed canvas | `components/workflow-builder.tsx` |

## The page recipe

Every page under `app/(app)/` is a client component in a centered column. The
shell — sidebar, workspace switcher, sign-out, scrolling `<main className="p-6">`
— already exists in `app/(app)/layout.tsx`. Do not rebuild it, and do not add a
second scroll container.

```tsx
'use client';

/**
 * What this page is (roadmap Section N).
 *
 * Why it looks the way it does, if that is not obvious.
 */
export default function ThingsPage() {
  const { data: things, isLoading, isError, error } = useThings();

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Things</h1>
        <p className="text-sm text-muted-foreground">
          One sentence saying what this is for and where it came from.
        </p>
      </div>

      {/* content */}
    </div>
  );
}
```

`max-w-3xl` for lists and forms, `max-w-4xl` when rows carry several columns of
metadata (runs, agent detail). Nothing else. Vertical rhythm is `space-y-6`
between sections and `space-y-3` between cards.

## Four states, every time

Any view backed by a request has four outcomes, and this app renders all four as
plain muted text rather than skeletons or spinners. Skeletons imply the shape of
what is coming; for a list that is often empty, they lie.

```tsx
if (!workspaceId) return <p className="text-sm text-muted-foreground">Select a workspace first.</p>;
if (isError)      return <p className="text-sm text-destructive">{(error as Error).message}</p>;
if (isLoading)    return <p className="text-sm text-muted-foreground">Loading…</p>;
if (!things?.length) return <p className="text-sm text-muted-foreground">No things yet.</p>;
```

Match the existing copy exactly — `Loading…` with a real ellipsis character,
`No things yet.` with the period. Eighteen places already say `Loading…`; a
nineteenth saying "Loading..." is visible drift.

An empty state earns a second sentence when the user cannot guess the next
action: *"No conversations yet. Start one from an agent's Chat tab."* If the
create form is right there on the page, one sentence is enough.

## Components

`components/ui/` has exactly four primitives: `button`, `card`, `input`,
`label`. That is not an oversight — everything else in the app is composed from
them plus raw Tailwind.

**Prefer raw elements over new primitives.** Selects and textareas are plain
`<select>` and `<textarea>` with the shared class string (see
`app/(app)/agents/page.tsx`); checkboxes are plain `<input type="checkbox">`.
Reach for a new file in `components/ui/` only when the same markup appears in
three or more places, and then match the house shape: `React.forwardRef`,
`cn()` merging an incoming `className`, `cva` if it has variants. Copy
`components/ui/button.tsx` as the template.

Icons are `lucide-react`, sized `h-4 w-4` inline and `h-3.5 w-3.5` inside dense
rows.

## Color

Use the semantic tokens — `bg-background`, `text-foreground`, `bg-card`,
`text-muted-foreground`, `border`, `bg-accent`, `text-destructive`. They are
defined as HSL triples in `app/globals.css` and mapped in `tailwind.config.ts`,
and they are what makes dark mode work. **A raw hex or a bare Tailwind gray in a
component is a bug.**

The one sanctioned exception is the status badge palette, where a literal color
carries meaning. Those always come in the same four-part shape so light and dark
both work:

```
bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200
```

Green for done, red for failed, amber for cancelled or waiting, orange for
awaiting approval, blue for running or informational, `bg-muted
text-muted-foreground` for neutral and queued.

Note the live inconsistency: `STATUS_STYLES` is copy-pasted into four files
(`runs/page.tsx`, `runs/[runId]/page.tsx`, `knowledge/page.tsx`,
`integrations/page.tsx`). If you touch status rendering, extract it to a shared
helper rather than adding a fifth copy.

## Data

Server state is React Query, client state is Zustand, and the boundary is
strict: anything the API owns is never mirrored into a store.

Every page is workspace-scoped. The id comes from `useWorkspaceStore`, rides as
the `x-workspace-id` header via `apiFetch`, and **must** appear in the query key
and in `enabled` — otherwise switching workspaces serves the previous tenant's
cached rows:

```tsx
const workspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);

useQuery({
  queryKey: agentKeys.all(workspaceId),
  enabled: Boolean(workspaceId),
  queryFn: () => apiFetch<{ agents: Agent[] }>('/api/agents', { workspaceId }),
  select: (data) => data.agents,
});
```

Key factories live beside their hooks (`agentKeys` in `lib/agents.ts`). Add to
those rather than inlining array literals. Mutations invalidate the keys they
touch in `onSuccess`; there is no optimistic updating anywhere, and adding it to
one page only would make the app feel inconsistent.

For the details — the streaming timeline, form handling, and the traps in both —
read `references/data-flow.md`.

## Verifying a change

- `npx --yes pnpm@9.12.0 --filter @agent-os/web typecheck`
- **Never run `next build` while `next dev` is serving.** They share `.next`,
  and the build overwrites what the dev server is reading — every route 404s
  until you restart it.
- Look at the result. A page that typechecks can still render an empty box.
  Drive it in a real browser and read the screenshot; there is a working
  Playwright driver pattern in `references/verifying.md`.

## Writing style in this codebase

Prettier is configured: single quotes, semicolons, trailing commas, 100 columns,
2-space indent. Comments explain *why*, cite the roadmap section when the
requirement comes from there, and are written in prose — the existing headers in
`components/run-timeline.tsx` and `app/(app)/layout.tsx` are the register to
match. Do not narrate what the code plainly does.

## Reference files

- `references/components.md` — the primitives, the composed components, and
  when to add a new one
- `references/data-flow.md` — React Query conventions, workspace scoping,
  forms, and the SSE streaming path including the CORS trap
- `references/verifying.md` — typechecking and driving the real app in a browser
