# Hoshino

Web app to search, filter, and organize GitHub starred repos — combinable filters (owner/org + multi-language + type) that GitHub's own star UI doesn't support.

## Docs

- `docs/REQUIREMENTS.md` — functional and non-functional requirements
- `docs/BUSINESS-RULES.md` — domain rules and constraints

## Structure

Feature-based. `src/`:

- `server/` — server-only code, never bundled to browser. `auth.ts` (better-auth config), `router/` (oRPC procedures, one file per domain + `index.ts` aggregator), `middleware/` (auth/context middleware).
- `orpc.ts` — client-side oRPC glue (`createTanstackQueryUtils`). Imported by `features/*/queries.ts`, not by `server/`.
- `db/` — drizzle client (`index.ts`, D1 driver with the Worker DB binding) + `schema.ts`.
- `features/<domain>/` — one dir per domain (e.g. `stars`, `tags`, `auth`). Each owns:
  - `schemas.ts` — zod input/output schemas
  - `queries.ts` — `orpc.<domain>.*.queryOptions()`/`.mutationOptions()` wrappers, not called inline in components
  - `components/`, `hooks/`, `lib/` — feature-local only
- `shared/components/` — cross-feature UI only (not domain-specific)
- `lib/` — generic app-level utils (`cva.ts` exports `cva` and `cn`, `auth-client.ts` browser better-auth client)
- `routes/` — thin, wires `features/*` into TanStack Router file routes

Rule: `server/` never imports from `features/` or client code. New backend code → `server/`. New domain UI/query code → `features/<domain>/`.

Use `pnpm run db:migrate` for local D1. Worker tests use isolated D1 migrations and SQLite-backed AuthStorage. Never point local tests at production or commit cutover exports. See `docs/d1-cutover.md` for operator-only steps.

## Commits and pull requests

Write commit messages and PR titles in US English. Use Conventional Commits with an imperative verb after the prefix, e.g. `fix(stars): preserve tag filters after sync`. Keep the header within 72 characters. For PR titles, reserve space for the ` (#123)` suffix that GitHub adds on squash. See the [contribution guide](CONTRIBUTING.md#commit-messages-and-pr-titles).

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues and are managed with `gh`. See `docs/agents/issue-tracker.md`.

### Triage labels

Uses the default five canonical triage labels. See `docs/agents/triage-labels.md`.

### Domain docs

Uses a single-context layout. See `docs/agents/domain.md`.
