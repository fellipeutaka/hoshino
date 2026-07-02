# Hoshino

Web app to search, filter, and organize GitHub starred repos — combinable filters (owner/org + multi-language + type) that GitHub's own star UI doesn't support.

## Docs

- `docs/REQUIREMENTS.md` — functional and non-functional requirements
- `docs/BUSINESS-RULES.md` — domain rules and constraints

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
