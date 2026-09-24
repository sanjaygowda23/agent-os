# Data flow

Server state is React Query. Client state is Zustand. The line between them is
strict: anything the API owns is never copied into a store, because two sources
of truth for the same row is how a UI starts lying.

## The one Zustand store

`stores/workspace-store.ts` holds the active workspace id and nothing else. It
persists to `localStorage` so a reload keeps the same workspace. The API
re-verifies membership on every request, so a stale or tampered value grants
nothing — it just 404s.

If you are about to add a second store, check first whether the thing belongs in
React Query (it came from the API), in `useState` (it is one component's
concern), or in the URL (the user should be able to link to it).

## Workspace scoping, and why it is not optional

Every resource in the app is per workspace. Three things must line up or you get
a cross-tenant cache bug that no test will catch:

```tsx
const workspaceId = useWorkspaceStore((s) => s.activeWorkspaceId);

useQuery({
  queryKey: agentKeys.all(workspaceId),   // 1. in the key
  enabled: Boolean(workspaceId),          // 2. do not fire without one
  queryFn: () => apiFetch<{ agents: Agent[] }>('/api/agents', { workspaceId }), // 3. in the header
  select: (data) => data.agents,
});
```

Miss (1) and switching workspaces shows the previous tenant's rows from cache.
Miss (2) and the request goes out without `x-workspace-id` and 400s on first
paint. Miss (3) and it 404s.

`apiFetch` (`lib/api.ts`) turns `workspaceId` into the `x-workspace-id` header,
sets `credentials: 'include'` for the Better Auth cookie, and throws
`ApiRequestError` carrying `status` and `code`. Never call `fetch` directly from
a component.

## Key factories

Keys live next to their hooks as a `const` object:

```ts
export const agentKeys = {
  all: (ws: string | null) => ['agents', ws] as const,
  detail: (ws: string | null, id: string) => ['agents', ws, id] as const,
  runs: (ws: string | null, agentId?: string) => ['runs', ws, agentId ?? 'all'] as const,
};
```

Add to the factory rather than inlining an array literal at the call site — the
invalidation in mutations reads from the same object, and a literal that drifts
by one element silently stops invalidating.

`lib/` is split by domain: `agents.ts`, `runs.ts`, `tools.ts`, `knowledge.ts`,
`integrations.ts`, `workflows.ts`, `workspaces.ts`, `operations.ts`. Put a new
hook in the file that owns the resource.

## Mutations

Mutate, then invalidate the keys you touched. No optimistic updates anywhere —
adding them to one page would make that page feel different from every other.

```tsx
export function useCreateThing() {
  const workspaceId = useWorkspaceId();
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateThingInput) =>
      apiFetch<{ thing: Thing }>('/api/things', { method: 'POST', body: input, workspaceId }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: thingKeys.all(workspaceId) });
    },
  });
}
```

Invalidate both the list and the detail when an update affects both — see
`useUpdateAgent`.

## Forms

Plain controlled React. No form library, no resolver.

- One `useState` per field.
- Disable submit on `mutation.isPending` **and** on empty required input:
  `disabled={createThing.isPending || !name.trim()}`.
- Label the button with its state: `{isPending ? 'Creating…' : 'Create'}`.
- Show the error under the form, not in a toast — there is no toast system:
  `{mutation.isError ? <p className="mt-3 text-sm text-destructive">{(mutation.error as Error).message}</p> : null}`
- Give every control an `id` and a matching `<Label htmlFor>`.

Validation lives in `@agent-os/types` as Zod schemas and is enforced by the API.
The client's job is to disable obviously invalid submits, not to reimplement the
rules.

## Streaming a run

Runs execute in the worker, not in the request, so watching one is two steps
(`lib/run-stream.ts`):

1. `POST /api/runs` enqueues and returns `{ runId, conversationId }`.
2. `GET /api/runs/:runId/stream` tails `run_events` as SSE.

Because it tails the durable event table rather than proxying the runtime, a
client can join late, reload, or watch a run someone else started and still see
the whole timeline. Reconnection sends `Last-Event-ID` with the last `seq` seen,
so a long run outliving one connection does not look like a failure.

### Three traps, all of which have bitten this codebase

**CRLF frame delimiters.** `sse-starlette` separates frames with `\r\n\r\n`. A
parser looking for `\n\n` finds nothing and the run appears to never start.
`normalise()` collapses CRLF before splitting — keep it if you touch the parser.

**Raw response writes skip Fastify hooks.** The stream route writes its head
with `reply.raw.writeHead`, which bypasses `@fastify/cors`'s `onSend`. Without
explicitly carrying the computed headers over, the browser rejects the stream
cross-origin and the live timeline silently never starts — while every
non-streaming route looks perfectly fine and the run really does complete in the
background. If you add another raw-write route, carry `reply.getHeaders()` over.

**Live view versus cache.** The chat renders streamed events from local state
while the run is in flight, then invalidates the run queries when it terminates.
Do not try to push each event into the React Query cache as it arrives.

### Cancelling

Pass an `AbortSignal` and also call `POST /api/runs/:id/cancel` — aborting the
fetch only stops watching, it does not stop the run.
