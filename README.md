# Hoshino

Hoshino organizes your GitHub stars. Sync repositories, tag them, and combine filters for owner, language, and repository attributes.

## Local development

Use a current Node.js LTS release, pnpm 11.22.0, and Docker Compose.

```sh
pnpm install --frozen-lockfile
cp .env.example .env
docker compose up -d
```

Keep the local database settings from `.env.example`. Compose starts PostgreSQL and the HTTP proxy used by the Neon client. Drizzle uses `DIRECT_DATABASE_URL` to bypass the Neon proxy.

Set `BETTER_AUTH_SECRET` to a random secret of at least 32 characters. Use dummy values for `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` for a signed-out smoke test. Before using real GitHub credentials, verify [BR-003](docs/BUSINESS-RULES.md#br-003-oauth-tokens-never-reach-the-client) ([#37](https://github.com/fellipeutaka/hoshino/issues/37)). A development GitHub OAuth app needs the callback URL `http://localhost:3000/api/auth/callback/github`.

```sh
pnpm run db:migrate
pnpm run dev
```

Open <http://localhost:3000>. The Cloudflare Vite plugin loads local `.env` values into the Worker. The Drizzle scripts load them with dotenvx.

## Session storage

Better Auth stores sessions in a SQLite-backed Durable Object. The Cloudflare development server runs the object locally. No separate cache service or credentials are needed. Session reads and revocation use the same strongly consistent storage. Existing sessions in the previous cache do not transfer, so users must sign in again.

## Verify a build

```sh
pnpm test
pnpm run type-check
pnpm exec cf build
pnpm exec cf deploy --dry-run
```

Type checking runs `pnpm run cf-typegen` to refresh the ignored declarations in `.cloudflare/types`. The build and dry run work without runtime credentials. To test the built Worker locally with your `.env`, run `pnpm run preview --port 3000` after stopping the dev server.

## Deploy to Cloudflare Workers

[cloudflare.config.ts](cloudflare.config.ts) pins the personal account and the `hoshino` Worker. TanStack Start handles SSR through `@tanstack/react-start/server-entry`. The Vite plugin builds the client assets and the server bundle with `nodejs_compat`. The Worker entry module also exports the session storage class declared in the typed config.

1. Sign in with `pnpm exec cf auth login`. Privately check `pnpm exec cf auth whoami --json` against the personal account owner and the full configured `accountId`. Check that `CLOUDFLARE_ACCOUNT_ID` is unset or matches in the shell, environment files, and CI. Recheck the target Worker in that account before publishing.
2. Follow the [GitHub OAuth rollout guide](docs/github-oauth-rollout.md) and verify BR-003 before allowing production sign-ins. Use a dedicated production Neon database, Better Auth secret, and GitHub OAuth app. Set `BETTER_AUTH_URL` to the HTTPS origin and the GitHub callback to `${BETTER_AUTH_URL}/api/auth/callback/github`.
3. Prepare a protected production-only JSON file outside the checkout with the five Worker keys in [.env.example](.env.example). Omit `DIRECT_DATABASE_URL`, which is only for Drizzle. Run `pnpm run db:migrate` in an isolated environment with the production variables and the intended Neon connection. Keep local overrides out of that environment.
4. Run the checks above. Verify `settings.accountId` in `.cloudflare/output/v1/config.json` and the name, compatibility settings, and secret declarations in `.cloudflare/output/v1/workers/default/worker.config.json`. The dry run only lists secrets supplied for upload. For initial provisioning, set `SECRETS_FILE` to the protected JSON file path and confirm all five hidden bindings in the dry run and the SQLite-backed AuthStorage export in Build Output before publishing.

```sh
pnpm exec cf deploy --dry-run --secrets-file "$SECRETS_FILE"
pnpm exec cf deploy --secrets-file "$SECRETS_FILE"
```

For a code-only update with existing secrets, use `pnpm run deploy`. Record the deployed version and URL, then verify HTTPS, sign-in, manual sync, filtering, tags, and immediate session revocation on logout. To roll back, select the previous known-good version under the Worker's **Deployments** tab in the personal account and choose **Rollback**. Check database compatibility separately because a Worker rollback leaves Neon data and schema unchanged. For the first release there is no prior version. Disable public routes and the workers.dev URL in the dashboard if you need to take it offline. Preserve the Durable Object namespace when rolling forward or back.

### Maintenance during a cutover

To pause requests during the [OAuth cutover](docs/github-oauth-rollout.md), build with `HOSHINO_MAINTENANCE=1`. This entrypoint preserves the SQLite namespace and responds to application and API requests with an uncached HTTP 503. Static assets remain available. For initial setup while the OAuth app is being registered, the protected file only needs `DATABASE_URL`, `BETTER_AUTH_URL`, and `BETTER_AUTH_SECRET`.

```sh
HOSHINO_MAINTENANCE=1 pnpm exec cf build
pnpm exec cf deploy --prebuilt --dry-run --secrets-file "$SECRETS_FILE"
pnpm exec cf deploy --prebuilt --secrets-file "$SECRETS_FILE"
```

Check the target account and Worker in Build Output before each deployment. To restore service, unset `HOSHINO_MAINTENANCE`, rebuild with the normal production commands above, and deploy with all five secrets. Keep the same Better Auth secret so existing credentials remain readable.
