# 0002 — pnpm workspaces + Turborepo

- **Status:** Accepted
- **Date:** 2026-09-22
- **Step:** 1 (Foundation)

## Context

Section 9 fixes a monorepo with `apps/*`, `packages/*` and `services/*`, but names no package manager or task runner.

## Decision

**pnpm workspaces** for dependency management, **Turborepo** for task orchestration. Internal packages are consumed as TypeScript source (`"main": "./src/index.ts"`) rather than built artifacts.

## Why

- pnpm's content-addressed store keeps `node_modules` small across the many packages Section 9 lists.
- `workspace:*` makes internal dependencies explicit.
- Turborepo gives `pnpm dev` / `pnpm test` across every app without extra scripting, and caches by task.
- Source-level consumption removes a build step between packages during development; Next.js handles it via `transpilePackages`, and the API runs through `tsx`.

## Alternatives

- **npm/yarn workspaces** — workable; pnpm is faster and stricter about phantom dependencies.
- **Nx** — more capability than this project needs, and Section 14 warns against over-building infrastructure.

## Consequences

`services/agent-runtime` is Python and sits outside the pnpm graph. It is listed in `pnpm-workspace.yaml` for structure, but its dependencies are managed separately from Step 2 onward.
