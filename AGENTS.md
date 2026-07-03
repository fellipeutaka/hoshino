# Hoshino

Web app to search, filter, and organize GitHub starred repos — combinable filters (owner/org + multi-language + type) that GitHub's own star UI doesn't support.

## Docs

- `docs/REQUIREMENTS.md` — functional and non-functional requirements
- `docs/BUSINESS-RULES.md` — domain rules and constraints

## Structure

Feature-based. `src/`:

- `server/` — server-only code, never bundled to browser. `auth.ts` (better-auth config), `router/` (oRPC procedures, one file per domain + `index.ts` aggregator), `middleware/` (auth/context middleware).
- `orpc.ts` — client-side oRPC glue (`createTanstackQueryUtils`). Imported by `features/*/queries.ts`, not by `server/`.
- `db/` — drizzle client (`index.ts`, neon-http driver for CF Workers compat) + `schema.ts`.
- `features/<domain>/` — one dir per domain (e.g. `stars`, `tags`, `auth`). Each owns:
  - `schemas.ts` — zod input/output schemas
  - `queries.ts` — `orpc.<domain>.*.queryOptions()`/`.mutationOptions()` wrappers, not called inline in components
  - `components/`, `hooks/`, `lib/` — feature-local only
- `shared/components/` — cross-feature UI only (not domain-specific)
- `lib/` — generic app-level utils (`utils.ts` cn helper, `auth-client.ts` browser better-auth client)
- `routes/` — thin, wires `features/*` into TanStack Router file routes

Rule: `server/` never imports from `features/` or client code. New backend code → `server/`. New domain UI/query code → `features/<domain>/`.

## Tracker

Issue tracker: GitHub Issues (this repo).

When implementing a requirement or rule:

- If `**Issue**:` is `(none yet)`, create an issue and write back the ID (e.g. `#12`).
- If an ID exists, check its state before proceeding.
- If it's already open and assigned/in-progress, warn the user and stop — do not proceed silently.
- After implementation, close the issue (or move it to the equivalent of "done").
- Never query all requirements/rules at session start — look up only the item you're about to work on.

## Docs Lookup

- **Documentation / API reference** — consult Context7 before writing code, especially for TanStack Start, oRPC, Better-Auth, Drizzle — these move fast and training data goes stale quickly.
- **Source code exploration** — use `opensrc` when debugging into a library's implementation. Never read `node_modules/` directly (compiled/minified).
  ```bash
  opensrc path <package>
  rg "pattern" $(opensrc path <package>)
  ```

## Plan Mode

- Make the plan extremely concise. Sacrifice grammar for the sake of concision.
- At the end of each plan, give a list of unresolved questions to answer, if any.
