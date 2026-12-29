# Deploy Hoshino on Cloudflare

Start with the [local setup in the README](../README.md#local-development). For a new installation, [check the target account and provision D1](#deploy-a-new-installation) before building for deployment.

## Storage

The Worker uses one D1 binding (`DB`) for users, account links, verification records, stars, tags and assignments. Better Auth keeps sessions in the existing SQLite-backed `AuthStorage` Durable Object. Preserve the Worker, namespace, named instance, public origin and Better Auth secret across upgrades. Logout invalidates a cookie on the next request.

For an existing Neon installation, **follow the [cutover and rollback guide](d1-cutover.md) before serving traffic**. A schema migration alone creates an empty library.

For the upstream move to `hoshino.fellipeutaka.com`, follow the [custom domain and rollback guide](custom-domain.md). After the switch, sign in again with the same GitHub account to reopen your library. Browser cookies stay on the previous host.

See the [monitoring runbook](monitoring.md) for failure checks, usage thresholds and incident response.

Optional [public homepage analytics](web-analytics.md) is off by default. The guide covers local verification, operator activation and how to disable collection.

[Agent access](mcp-release.md) is off by default. Migrate through `0017_protect_recovery` before serving any mode. Check the release blockers and rollback procedure before enabling it.

## Verify a build

```sh
pnpm test
pnpm run type-check
pnpm run lint
pnpm run build
pnpm run test:domain
pnpm run test:sync
pnpm exec cf deploy --dry-run
```

`test:sync` runs the last build in local Miniflare and checks sync outcomes for two synthetic users. Worker tests apply D1 migrations to isolated local test databases and stub GitHub. Type checking refreshes the ignored declarations in `.cloudflare/types`. A build and dry run can use the local placeholder ID. Never publish that placeholder.

### Search and link previews

Run `pnpm run test:domain` after building to check the following HTTP responses in local Miniflare with synthetic credentials.

- The HTML heads of `/` and `/privacy` must each provide a page-specific title, description, canonical URL and social preview without running JavaScript. Signed-in visitors and requests with filters must receive the same public metadata as anonymous visitors.
- Self-hosted installations use their own public HTTPS origin from `BETTER_AUTH_URL` for the canonical and social URLs. The preview URL must serve a 1200 × 630 PNG directly to anonymous crawlers.
- Crawlers can index the home page and fetch its assets. `/robots.txt` discourages crawling `/api/` and `/mcp`, and API responses including authentication and library exports carry `X-Robots-Tag: noindex`. Crawlers blocked by robots.txt may never see this header. Session checks protect the library.

## Deploy a new installation

1. [cloudflare.config.ts](../cloudflare.config.ts) pins the upstream Worker to `hoshino` in the maintainer's personal account. **Forks must replace the account ID and choose their own Worker name** before provisioning anything. Use a separate database and Worker for each environment. Sign in with `pnpm exec cf auth login`. Check `pnpm exec cf auth whoami --json` privately. Set `CLOUDFLARE_ACCOUNT_ID` to the full verified ID, matching the config, and check shell, CI and environment files for overrides.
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

3. Follow the [OAuth safeguards](github-oauth-rollout.md). Prepare a protected JSON file outside the checkout with the four Worker secrets in [.env.example](../.env.example). Use the HTTPS origin for `BETTER_AUTH_URL` and register `${BETTER_AUTH_URL}/api/auth/callback/github`. Set `SECRETS_FILE` to its path. Keep deployment credentials and IDs out of this file.
4. Run the checks above with `HOSHINO_D1_ID` exported. Verify `settings.accountId` in `.cloudflare/output/v1/config.json`, then inspect `.cloudflare/output/v1/workers/default/worker.config.json` for the intended Worker, D1 UUID, compatibility settings and SQLite-backed AuthStorage export. Check the dry run lists the DB binding and the four hidden secrets before deploying the exact build.

   ```sh
   pnpm exec cf deploy --prebuilt --dry-run --secrets-file "$SECRETS_FILE"
   pnpm exec cf deploy --prebuilt --secrets-file "$SECRETS_FILE"
   ```

For subsequent code-only updates, rebuild with the same production ID and omit the secrets file if bindings are unchanged. Record the version and URL. Verify HTTPS, sign-in, manual sync, filtering, tags and logout. A Worker rollback leaves the database and Durable Object contents in place. Confirm schema compatibility and account for writes before reverting.
