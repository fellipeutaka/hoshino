# Contributing to Hoshino

## Propose a change

**Keep security concerns private.** Follow the [security policy](SECURITY.md#report-a-vulnerability) to report a vulnerability through GitHub. If **Report a vulnerability** is unavailable, keep the details private until reporting is enabled. Redact credentials and private repository data even in private reports.

For bugs and feature proposals, search [open and closed issues](https://github.com/fellipeutaka/hoshino/issues?q=is%3Aissue). If you find a match, add any new information there. Otherwise, open an issue describing the problem and your proposed outcome. For bugs, include steps to reproduce, what you expected and what happened.

## Run Hoshino locally

Follow the [README setup](README.md#local-development) with a current Node.js LTS release and the pinned pnpm 12.31.0.

```sh
pnpm install --frozen-lockfile
cp .env.example .env
```

In `.env`, keep `BETTER_AUTH_URL` set to `http://localhost:3000` and replace `BETTER_AUTH_SECRET` with a random local secret of at least 32 characters.

- To work **signed out**, set `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` to nonempty dummy values.
- To test **GitHub sign-in** (optional), use credentials from a development OAuth app with the callback URL `http://localhost:3000/api/auth/callback/github`.

```sh
pnpm run db:migrate
pnpm run dev
```

Open <http://localhost:3000>. Rerun the local D1 migration command after pulling new migrations. Leave `HOSHINO_D1_ID` unset. Keep production bindings, credentials and cutover exports out of local development and tests.

## Make the change

- Keep backend code in `src/server/` and out of browser bundles. Server code must never import from `src/features/` or other client code. Keep routes thin and put domain UI in `src/features/<domain>/`.
- Wrap oRPC query and mutation options in the feature's `queries.ts`. Components consume these wrappers. See [the stars queries](src/features/stars/queries.ts).
- A **starred repository** is a repository in a user's Hoshino library that they starred on GitHub. A **filter selection** is the set of active criteria that narrow the list of starred repositories.
- Use the [domain glossary](CONTEXT.md) and check relevant [architecture decisions](docs/adr/). Update the glossary when terms change and the [requirements](docs/REQUIREMENTS.md) or [business rules](docs/BUSINESS-RULES.md) when behavior or constraints change.
- Add or update [tests](tests/) for observable behavior. For a bug, reproduce it with a failing test before fixing it. For example, verify which starred repositories remain visible after a filter selection.
- For UI changes, complete the affected flow with the keyboard. Check focus order and visibility, accessible names and screen reader announcements for status changes.

## Commit messages and PR titles

Write commit messages and PR titles in US English. Follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) and start the description with an imperative verb. Use a lowercase type and an optional kebab-case scope, as in `fix(stars): preserve tag filters after sync` or `docs: explain local setup`.

Keep the first line within 72 characters. GitHub uses the PR title for the squash commit and appends the PR number. Leave room for that suffix and let GitHub add it. For example, ` (#123)` takes seven characters, leaving 65 for the title.

Lefthook runs Commitlint when you commit. The `commit-messages` check validates every commit in the PR, the title and the resulting squash header, including after title edits. Review the wording and verb tense yourself. To check a title locally, run `printf '%s\n' 'fix(stars): preserve tag filters after sync (#123)' | pnpm exec commitlint` with your title and PR number.

## Verify and open a pull request

```sh
pnpm test
pnpm run type-check
pnpm run lint
pnpm run build
```

Worker tests apply migrations to isolated local D1 databases, use SQLite-backed `AuthStorage` and stub GitHub. The route tree is checked in, so you can run these checks before starting the dev server.

Open a pull request for one change. Link the issue, summarize what changed and why, and list the commands you ran and their results. Include steps reviewers can repeat, the expected outcome and any accessibility checks you performed.
