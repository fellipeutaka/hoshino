# Hoshino

Hoshino organizes your GitHub stars. Sync repositories, tag them, and combine filters for owner, language, and repository attributes.

## Export your library

Sign in and choose **Export library (JSON)** below the repository list. The download includes every page, regardless of filters, and uses the stored sync snapshot and your current tags. It leaves the library unchanged and makes no GitHub requests.

**Keep the file private.** It can contain private repository details, personal tags and repositories you previously unstarred.

`GET /api/library/export` requires a valid session and returns `401` without one. The response is a UTF-8 JSON attachment named `hoshino-library.json` with `Cache-Control: private, no-store`. It excludes account records, credentials and cookies.

The top-level object has `version: 1` and three arrays. An empty library has three empty arrays.

| Array | Contents |
| --- | --- |
| `repositories` | One record per numeric GitHub repository ID (`githubRepoId`), with `name`, `fullName`, `ownerLogin`, `htmlUrl`, `description`, `language`, `stargazersCount`, `isPrivate`, `isFork`, `isTemplate`, `isArchived`, `isMirror`, `isSponsorable`, `githubCreatedAt`, `starredAt`, `syncedAt` and `isStarred`. |
| `tags` | Each tag's string `id` and original `name`, including tags with no assignments. |
| `assignments` | Each `githubRepoId` and `tagId` pair links a repository to a tag by its `id`. A repository may have multiple tags and a tag may belong to multiple repositories. |

Dates are ISO 8601 strings in UTC. Unavailable metadata appears as `null`. An inactive record has `isStarred: false`. Hoshino retains its last known details and tag assignments in case you star it again.

## Local development

Use a current Node.js LTS release and pnpm 12.31.0. The project includes the Cloudflare CLI (`cf`). Local development needs no Cloudflare login, database URL or separate database process.

```sh
pnpm install --frozen-lockfile
cp .env.example .env
```

Set `BETTER_AUTH_SECRET` to a random secret of at least 32 characters. For a signed-out smoke test, dummy values work for `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`. For sign-in, use a development GitHub OAuth app with callback URL `http://localhost:3000/api/auth/callback/github`.

```sh
pnpm run db:migrate
pnpm run dev
```

Open <http://localhost:3000>. The Vite plugin loads local secrets from `.env`. The dev server uses a local D1 database and a SQLite-backed Durable Object in `.cloudflare/state`. The migration command always targets the local database. Rerun it after pulling migrations. Generate schema changes with `pnpm run db:generate` and review the SQL in [drizzle](drizzle) before applying it.

## Storage

The Worker uses one D1 binding (`DB`) for users, account links, verification records, stars, tags and assignments. Better Auth keeps sessions in the existing SQLite-backed `AuthStorage` Durable Object. Preserve the Worker, namespace, named instance, public origin and Better Auth secret across upgrades. Logout invalidates a cookie on the next request.

For an existing Neon installation, **follow the [cutover and rollback guide](docs/d1-cutover.md) before serving traffic**. A schema migration alone creates an empty library.

For the upstream move to `hoshino.fellipeutaka.com`, follow the [custom domain and rollback guide](docs/custom-domain.md). After the switch, sign in again with the same GitHub account to reopen your library. Browser cookies stay on the previous host.

See the [monitoring runbook](docs/monitoring.md) for failure checks, usage thresholds and incident response.

Optional [public homepage analytics](docs/web-analytics.md) is off by default. The guide covers local verification, operator activation and how to disable collection.

## Verify a build

```sh
pnpm test
pnpm run type-check
pnpm run lint
pnpm run build
pnpm run test:domain
pnpm exec cf deploy --dry-run
```

Worker tests apply D1 migrations to isolated local test databases and stub GitHub. Type checking refreshes the ignored declarations in `.cloudflare/types`. A build and dry run can use the local placeholder ID. Never publish that placeholder.

### Search and link previews

Run `pnpm run test:domain` after building to check the following HTTP responses in local Miniflare with synthetic credentials.

- The HTML heads of `/` and `/privacy` must each provide a page-specific title, description, canonical URL and social preview without running JavaScript. Signed-in visitors and requests with filters must receive the same public metadata as anonymous visitors.
- Self-hosted installations use their own public HTTPS origin from `BETTER_AUTH_URL` for the canonical and social URLs. The preview URL must serve a 1200 × 630 PNG directly to anonymous crawlers.
- Crawlers can index the home page and fetch its assets. `/robots.txt` discourages crawling `/api/`, and API responses including authentication and library exports carry `X-Robots-Tag: noindex`. Crawlers blocked by robots.txt may never see this header. Session checks protect the library.

## Deploy a new installation

1. [cloudflare.config.ts](cloudflare.config.ts) pins the upstream Worker to `hoshino` in the maintainer's personal account. **Forks must replace the account ID and choose their own Worker name** before provisioning anything. Use a separate database and Worker for each environment. Sign in with `pnpm exec cf auth login`. Check `pnpm exec cf auth whoami --json` privately. Set `CLOUDFLARE_ACCOUNT_ID` to the full verified ID, matching the config, and check shell, CI and environment files for overrides.
2. Choose a unique database name. Preview the creation request, check the account, then create the database once. Export its returned UUID as `HOSHINO_D1_ID` in the deployment shell. Check the returned name and UUID before applying remote migrations.

```sh
pnpm exec cf d1 create --name hoshino-production --dry-run
pnpm exec cf d1 create --name hoshino-production
# Set HOSHINO_D1_ID before continuing.
pnpm exec cf d1 get "${HOSHINO_D1_ID:?}"
pnpm exec cf d1 migrations apply "$HOSHINO_D1_ID" --dir drizzle --dry-run
pnpm exec cf d1 migrations apply "$HOSHINO_D1_ID" --dir drizzle
pnpm exec cf d1 migrations list "$HOSHINO_D1_ID" --dir drizzle
```

3. Follow the [OAuth safeguards](docs/github-oauth-rollout.md). Prepare a protected JSON file outside the checkout with the four Worker secrets in [.env.example](.env.example). Use the HTTPS origin for `BETTER_AUTH_URL` and register `${BETTER_AUTH_URL}/api/auth/callback/github`. Set `SECRETS_FILE` to its path. Keep deployment credentials and IDs out of this file.
4. Run the checks above with `HOSHINO_D1_ID` exported. Verify `settings.accountId` in `.cloudflare/output/v1/config.json`, then inspect `.cloudflare/output/v1/workers/default/worker.config.json` for the intended Worker, D1 UUID, compatibility settings and SQLite-backed AuthStorage export. Check the dry run lists the DB binding and the four hidden secrets before deploying the exact build.

```sh
pnpm exec cf deploy --prebuilt --dry-run --secrets-file "$SECRETS_FILE"
pnpm exec cf deploy --prebuilt --secrets-file "$SECRETS_FILE"
```

For subsequent code-only updates, rebuild with the same production ID and omit the secrets file if bindings are unchanged. Record the version and URL. Verify HTTPS, sign-in, manual sync, filtering, tags and logout. A Worker rollback leaves the database and Durable Object contents in place. Confirm schema compatibility and account for writes before reverting.

## License

Hoshino is licensed under the [MIT License](LICENSE). See the [third-party notices](public/third-party-notices.txt) for the licenses of bundled fonts, icons and other assets.
