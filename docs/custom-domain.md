# Move the existing Hoshino Worker to a custom domain

This is an operator procedure for [#56](https://github.com/fellipeutaka/hoshino/issues/56). **Wait for explicit approval for production changes.** The target is the existing `hoshino` Worker in the maintainer's personal account. Keep its GitHub OAuth app, D1 database and SQLite-backed `AuthStorage` namespace. There is no data migration.

Tell users to open <https://hoshino.fellipeutaka.com/> and **sign in again with the same GitHub account** after the switch. Cookies belong to the old host. A fresh sign-in opens the existing library and tags. An in-flight sign-in must be restarted. Never copy cookies, tokens or callback URLs between hosts.

## Rehearse locally

From a clean checkout with the pinned dependencies, no deployment credentials and no production bindings, run the following checks.

```sh
pnpm test
pnpm run type-check
pnpm run lint
pnpm run build
pnpm run test:domain
HOSHINO_CUSTOM_DOMAIN=1 pnpm run build
pnpm run test:domain
```

`test:domain` runs the **last normal app build** in local Miniflare. Each instance starts with an isolated D1 database and applies the Drizzle migrations. The suite uses synthetic credentials and local responses for GitHub OAuth and API requests. It blocks all other outbound Worker requests.

The suite checks redirects and rejected requests on the old host, the home page and favicon on the new host, and OAuth callbacks on both hosts and localhost. It signs in on the old host, syncs a starred repository and assigns a tag. It then changes `BETTER_AUTH_URL` on the same instance, keeping D1 and SQLite-backed `AuthStorage`. A fresh sign-in with the same GitHub account must recover the tagged library **before sync**. The suite also checks manual sync, combined filters and session revocation on the new host. It cannot verify DNS, TLS or a real GitHub login. Discard rehearsal builds before deployment.

The typed `cf` configuration declares the [Custom Domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) only for production builds with `HOSHINO_CUSTOM_DOMAIN=1`. Keep this build flag on for subsequent upstream deployments, including maintenance. It keeps `workersDev` enabled for old bookmarks and disables preview URLs. The application starts retiring the old host only when the deployed `BETTER_AUTH_URL` has the origin `https://hoshino.fellipeutaka.com`. Leave the flag unset for forks and local development.

## Preflight

1. Review [#39](https://github.com/fellipeutaka/hoshino/issues/39), [#43](https://github.com/fellipeutaka/hoshino/issues/43) and the [OAuth safeguards](github-oauth-rollout.md). Verify the **current** version, routes and bindings in the dashboard. Stop if the installation is not already on the expected D1 schema. Handle a [D1 cutover](d1-cutover.md) separately.
2. Check `pnpm exec cf auth whoami --json` privately. Match the owner and full personal account ID (ending in `e800f7`) against [the config](../cloudflare.config.ts), shell, environment files, CI and Build Output. Confirm the active `fellipeutaka.com` zone belongs to that same account. Check DNS records including wildcards and CNAMEs, Worker routes, other custom domains, redirects and cache rules for `hoshino.fellipeutaka.com`. Stop on conflicts, ambiguity or any prompt to replace a record. Let Cloudflare manage DNS and the certificate.
3. Save the last good commit, deployed version, domain and preview settings, production GitHub homepage and callback, and protected rollback configuration privately. Match `HOSHINO_D1_ID` to the existing `DB` UUID. Verify the SQLite namespace, class and named instance `better-auth`. Preserve the exact `BETTER_AUTH_SECRET`, client ID and client secret. Prepare protected old and new secrets files outside the checkout per the [deployment guide](deployment.md#deploy-a-new-installation). Only `BETTER_AUTH_URL` changes. Keep the separate local app at `http://localhost:3000/api/auth/callback/github`.
4. Schedule a short maintenance window. Restrict public ingress including alternate routes, drain writes and sign-ins, and reserve operator access for smoke checks. Record a baseline for an existing account privately. Avoid logging URLs with parameters, headers, private library contents, OAuth responses or secrets.

## Switch

1. Export `HOSHINO_CUSTOM_DOMAIN=1` and the verified production `HOSHINO_D1_ID` in a dedicated operator shell. Build with `HOSHINO_MAINTENANCE=1 pnpm run build`. Inspect `.cloudflare/output/v1/config.json` and `workers/default/worker.config.json` under the same output directory. Confirm account, Worker, single custom domain, `workersDev: true`, `previewUrls: false` and the unchanged SQLite export. Maintenance intentionally omits DB and GitHub bindings. Review `pnpm exec cf deploy --prebuilt --dry-run` before authorizing `pnpm exec cf deploy --prebuilt` for this exact build.
2. Verify the domain is attached to the same Worker, DNS resolves, the certificate is valid for the hostname and HTTPS works. Wait for provisioning. Confirm both hosts return uncached 503 responses on the homepage, auth and RPC. Check asset delivery. Stop if another rule redirects API requests or caches responses.
3. In the existing production GitHub OAuth app, set the homepage to `https://hoshino.fellipeutaka.com` and callback to `https://hoshino.fellipeutaka.com/api/auth/callback/github`. Unset `HOSHINO_MAINTENANCE` and rebuild with the domain flag still set. Recheck the domain settings, account, DB UUID, SQLite export and four hidden secrets. Follow [deployment step 4](deployment.md#deploy-a-new-installation) to dry-run and publish the reviewed prebuilt app with the new secrets file. Verify the intended version serves 100% of requests.

## Validate before reopening

- Check HTTPS and a single hop from the old home at `https://hoshino.fellipeutaka.workers.dev/`. Ordinary GET and HEAD visits receive 302 to exactly `https://hoshino.fellipeutaka.com/#` with `Cache-Control: no-store` and `Referrer-Policy: no-referrer`. The empty fragment prevents inheritance. Use harmless markers to confirm the query and fragment disappear. Check a returning browser with its old host-only cookie. The destination should be signed out in a fresh browser profile.
- Without following redirects, check old callbacks, session and RPC requests, writes and credential-bearing clients return 410 without Location or Set-Cookie. Use synthetic input only. The Worker handles `/` and API paths first. Public static assets can still be served directly on both hosts. Verify the canonical home, favicon and referenced JS and CSS load successfully with the right content types. Check anonymous session lookup returns `null` and a protected RPC returns 401.
- Sign in through GitHub as the existing user. Inspect the library and tag assignments **before sync**. Stop on an unexpected empty library, duplicate link or missing private stars. Wait for any existing [sync cooldown](BUSINESS-RULES.md#manual-sync-cooldown-53) to expire. Run manual sync, combine search, owner, language, attribute and tag filters, and create, assign, filter by, unassign and delete a temporary tag. Check the blocked token endpoints per the OAuth guide. Sign out and verify session lookup returns `null` and the previous session is rejected immediately.
- Record UTC time, operator, commit, version, host, pass/fail per check and rollback decision in the private change record. Keep only sanitized results. Reopen ingress after all checks pass and monitor auth, sync and asset errors.

## Roll back

1. On any failed check, restrict ingress again and drain writes. Return to the verified maintenance build on both hosts. Keep the same D1 database and Durable Object state, including any new writes. A Worker rollback does not undo DNS, OAuth settings or storage changes.
2. Restore the saved production GitHub homepage and callback (`https://hoshino.fellipeutaka.workers.dev/api/auth/callback/github`). Remove only the newly attached Custom Domain from this Worker and verify managed DNS cleanup. Restore the saved route and preview settings, including the old workers.dev endpoint. Unset the domain and maintenance build flags.
3. Restore the recorded application version and original bindings, including `BETTER_AUTH_URL=https://hoshino.fellipeutaka.workers.dev`. If a version rollback cannot restore them, rebuild the saved commit with the same D1 ID and redeploy with the protected old secrets after reviewing the dry run. Verify the original GitHub app, encryption secret, SQLite namespace and D1 binding.
4. Repeat HTTPS, asset, sign-in, library, sync, tag, filter and logout checks on the previous host before reopening. Recheck the route settings after deployment. Record the outcome and tell users to restart sign-in there. Keep traffic paused if identity or data integrity is uncertain.
