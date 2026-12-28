# Optional private stars with GitHub OAuth

Research for [#49](https://github.com/fellipeutaka/hoshino/issues/49) · 2026-12-28 · Hoshino [f0e40c4](https://github.com/fellipeutaka/hoshino/tree/f0e40c4260ffeaed9e5193550335f4526756f14d) · Better Auth 1.7.32

**Go for an isolated pilot. Keep production unchanged.** GitHub [explicitly describes separate tokens for sign-in and private repositories][multiple]. Ask for `read:user user:email` at sign-in. Offer a separate, authenticated “Include private stars” action that explains the write access before requesting `repo`. Keep the narrow credential independent. Turning off private stars must work locally even if remote revocation fails.

This reduces how many people grant write access. It cannot give private OAuth users read-only access. If zero repository writes is a launch requirement, continue the [GitHub App pilot](https://github.com/fellipeutaka/hoshino/issues/49). Either path needs an explicit decision on [FR-001 and FR-002](REQUIREMENTS.md) before promising which stars sync.

## What GitHub guarantees

| Question | Evidence and consequence |
| --- | --- |
| Which scopes? | [OAuth scopes][scope] grant public reads even without repository scopes. `read:user` permits [private profile fields][user] and `user:email` permits [email lookup][email]. They support the current login flow. `public_repo` allows writes, `read:repo_hook` concerns hooks, and there is no `read:repo`. `repo` includes reading and writing code and managing other resources within the user's rights. [Organization restrictions][org] can still block private repositories. |
| Which endpoint? | Keep authenticated [`GET /user/starred`][stars] as the first pilot candidate. Compare [`GET /users/{username}/starred`][named] authenticated as the same person using the login from `GET /user`. The latter explicitly returns token-visible stars even without OAuth scopes for the owner. An unauthenticated call can return an empty list for a private profile. Neither path is a public-only filter. Use `Accept: application/vnd.github.star+json` for `starred_at`, `per_page=100` and follow [`Link` next pages][pages]. Verify both routes with the narrow token. |
| What happens on repeat login? | Always specify space-separated scopes. [Omitting `scope`][flow] can silently issue the union of previously authorized scopes. GitHub documents [a ten-token limit per user, app and scope combination and an hourly issuance limit][multiple]. An explicit narrow request does not revoke earlier tokens. Never depend on seeing another consent screen. `prompt=select_account` requests an account picker. |
| Which scopes were granted? | Users can restrict scopes during or after authorization. GitHub [normalizes implied scopes][scope], e.g. `user` subsumes `user:email`. Parse the [exchange response][flow] and [`X-OAuth-Scopes`][scope] as sets, splitting commas and whitespace, dropping blanks and duplicates. Compare exact names against a per-purpose allowlist. Reject extra authority such as `user`, `public_repo` or unexpected `repo`. `X-Accepted-OAuth-Scopes` describes the endpoint. |
| How to verify? | Check identity with [`GET /user`][user] on every new or refreshed token, as [GitHub advises][flow]. Verify scopes before activation and again on manual sync. The server can [check a token][check] via `POST /applications/{client_id}/token` with app Basic authentication and the access token in the body. Check app, scopes and subject against the expected values. Invalid tokens return 404. Missing, null or conflicting evidence cannot enable private access. Suppress request and response bodies, which can contain credentials. |
| Does sponsorship work? | [GraphQL supports OAuth][graph] and [`Repository.hasSponsorshipsEnabled`][field] describes the Sponsor button. The classic PAT guidance does not settle access to this field for this OAuth pair. Run the actual nodes query. Keep successful REST rows, mark unavailable attributes unknown and report partial sync per [ADR-0001](adr/0001-repository-attribute-filtering.md). Never escalate for enrichment. |

For a [GitHub App user token][app], [Starring read][stars] plus [Email addresses read][email] and required metadata access avoid repository writes. Its resource access is the intersection of the user's and the app's. Selected installations and [organization approval][compare] can leave gaps. OAuth avoids per-repository installation but still cannot guarantee every private star. A GitHub App's empty scope string has different semantics. Use installation and permission checks there.

## Where a configuration-only change fails

[Hoshino's provider](../src/server/auth.ts) currently requests `repo` on every login, wraps token exchange and profile errors, encrypts tokens, disables browser token routes and leaves the account cookie off. The [button](../src/features/auth/components/auth-button.tsx) supplies only provider and callback. The [auth route](../src/routes/api/auth/$.ts) forwards requests to Better Auth.

- The pinned [GitHub provider][provider] appends configured and request scopes to `read:user user:email` unless defaults are disabled. Its [URL builder][url] joins them without deduplication. Use `disableDefaultScope: true, scope: ["read:user", "user:email"]`. Both [sign-in][signin] and [linking][account] accept caller scopes. Guard both server-side. Disable unused linking paths and block implicit email linking.
- [State generation][state] and [validation][validate] protect the redirect. The [callback][callback] parses state before exchanging the code. The stateful flow checks a signed cookie and deletes the stored verification record. [Account linking][link] checks the original session after exchange and permits a new account key under certain email conditions. This doesn't pin the intended GitHub ID. The provider fetches `/user` and `/user/emails`, falling back to the primary or first email when the profile hides it.
- The [token parser][parser] splits strings on whitespace. GitHub's comma-delimited response can be one array element. [Linking][link] merges historical scopes and overwrites credentials. Repeat sign-in updates defined token fields while omitting scope. [Server token lookup][account] returns stored scopes and can refresh using old fields. Neither `account.scope` nor a successful callback establishes authority.

### Isolated observations

**22 Worker cases passed, including checks that reproduce unsafe behavior.** In a disposable archive of the commit above, I changed only the provider configuration as proposed for public login and the [OAuth fixture](../tests/fixtures/github-auth.ts) and [test file](../tests/github-oauth.test.ts). I ran `pnpm test tests/github-oauth.test.ts` with [isolated D1 and AuthStorage](../vitest.config.ts), mocked fetch and synthetic credentials. The 12 existing cases used a hidden profile email, verified primary email and narrow token response. The mixed public/private fixture still saved both rows. That demonstrates missing filtering, without establishing what GitHub will return.

The ten additional probes used real Better Auth handlers. These inputs and observations are a reproduction guide for permanent Worker coverage. The temporary harness is outside this branch.

| Probe | Observed in the scratch copy |
| --- | --- |
| 1. Send `scopes: ["repo"]` to ordinary sign-in | The URL included `repo`. S256 matched the verifier sent during exchange. |
| 2. Link with `repo`, then sign in narrowly | The same row kept `read:user,user:email,read:user,repo,user:email` and an omitted old refresh token after replacing the access token. |
| 3. Simulate a broad reply on narrow re-login | The new broad token was stored while the scope column stayed narrow. |
| 4. Link GitHub #456 instead of #123 with identical verified email | Both accounts belonged to one local user. |
| 5. Log out before link callback | Exchange happened, linking failed and the old credential survived. |
| 6–7. Deny and replay, or change state | Denial preserved the old credential. Sequential replay and wrong state failed before exchange. |
| 8. Return 401 on the REST page | Sync returned 500. Missing credentials already use 412 in the [router](../src/server/router/stars.ts). |
| 9. Start with a broad pair near expiry, then return a narrow token without refresh or expiry | The old refresh and expiry survived. Manual sync used the old refresh to obtain the mock's broad token again. This tests mixed token lifetimes, without claiming GitHub always mixes them. |
| 10. Grant only profile and email during a `repo` link | Linking reported success and replaced the credential. |

## Proposed behavior for the pilot

1. **Bind the library.** Use the verified numeric GitHub ID plus the local owner and account row. The [schema](../src/db/schema.ts) allows multiple GitHub links per user. [Sync](../src/server/stars/manual-sync-adapters.ts) chooses the most recently updated connected account. Block ambiguous legacy links pending explicit resolution. Never select by recency or email. A different subject must leave the old library untouched.
2. **Separate authorization from login.** Use a dedicated server-managed authorization flow for the second credential. Request `repo` alone when using `/user` solely to verify identity. A Better Auth link experiment adds `repo` to the base pair and would replace the original token. Bind short-lived, single-use state to purpose, live session, owner, expected GitHub ID, connection version and fixed redirect. Keep [S256 PKCE][flow], check state and session before exchange and send the original verifier to GitHub. Recheck atomically at commit. Declines, insufficient permission, logout and replay cannot activate private sync. Dispose of any newly issued rejected token without deleting another user's grant.
3. **Rotate safely.** Store encrypted token pairs separately on the server under [BR-002 and BR-003](BUSINESS-RULES.md). Replace the whole pair and expiry fields together, clearing omissions. Serialize refresh per credential. [GitHub documents][lifetime] eight-hour expiring access tokens, refresh expiry after six months without use and mandatory expiration for new GitHub.com registrations from January 5, 2027. Opting in does not retire existing non-expiring tokens. [Refresh rotates tokens and cannot change scope][refresh]. On a rejected refresh or 401, block the affected credential, hide unverified private rows and offer same-ID reconnect. Distinguish [rate limits and masked 404s][errors] from revoked credentials. Keep [existing protections](github-oauth-rollout.md).
4. **Make local downgrade immediate.** Disable private use, invalidate pending requests, advance the connection version and evict private data from all sessions and caches. [Current cache clearing](../src/features/auth/hooks/use-session.ts) only observes user ID changes. Quarantine legacy, unknown or unexpectedly broad credentials from sync and refresh. Keep only encrypted material needed for revocation until cleanup. Never erase the owner, account, star IDs or tag links.
5. **Explain remote cleanup.** [Delete one token][delete] with `DELETE /applications/{client_id}/token` to retire a known token. This cannot establish that every old grant or refresh path is gone. For a clean reset, explain the impact and [delete the authorization][grant] with `DELETE /applications/{client_id}/grant`, app Basic auth and a valid token for the verified owner. A 204 revokes **all** this user's tokens for the app, including public access. Reconnect narrowly afterward. On failure keep cleanup pending and offer [GitHub settings][settings]. Signing out, toggling a flag and obtaining a new token do not prove remote revocation.
6. **Protect the snapshot.** Filter public mode to positively public rows before enrichment, counts or storage. Check `private === false` and explicit `visibility === "public"`, handling internal or unknown visibility conservatively. Separate pagination success, visibility and enrichment. [Current sync](../src/server/stars/manual-sync.ts) uses `!partial` to [mark every missing star unstarred](../src/server/stars/manual-sync-adapters.ts). Hide missing or inaccessible rows, including formerly public ones, until verified again. A missing row or masked 404 alone cannot establish unstar. Keep assignments intact. Apply the same visibility rule to [lists, totals, facets](../src/server/router/stars.ts) and [tag writes](../src/server/tags/star-tag.ts). Reject obsolete sync and refresh writes inside the atomic commit. Failed pagination preserves the snapshot independently of any access block. Restore only rows returned by a new manual sync.
7. **Define the detection window.** Local changes can block access immediately. External access loss may go undetected between checks. [Manual sync only](BUSINESS-RULES.md) precludes assuming a continuously fresh snapshot. Before launch decide how long private evidence remains valid, hide expired evidence and require fresh verification before displaying it. Roll back by disabling the private flow and hiding unverified data. Never silently restore broad defaults.

## Evidence still needed

Open the [offline prototype](../src/server/stars/github-progressive-oauth.prototype.html) locally. Nine walkthroughs and 92 button presses exercise the proposed decisions with synthetic data. It models full grant removal as the conservative reset. It cannot verify network responses, concurrent transactions or real consent screens.

With approved test accounts and a dedicated development registration only, record sanitized outcomes for these checks.

- Compare first login, repeat explicit narrow login, optional upgrade, cancellation, reduced grants, prior broad authorization and subsequent narrow login. Compare requested, exchanged, header and checked scopes. Verify the original token independently after each transition.
- Compare both paginated REST paths with public and private profiles, hidden email, known public/private stars, internal visibility, organization restrictions and SSO. Check timestamps, visibility fields and GraphQL results under each token. Compare the same fixtures against no, selected, full and removed GitHub App installations.
- Verify rotating and legacy tokens, single-token deletion including refresh behavior, full grant removal, timeout recovery and same-ID reconnect. Repeat after a GitHub account switch, concurrent tabs, revoked sessions and delayed sync or refresh. Confirm no private metadata survives in public views, counts, tag operations, errors or caches and that permitted assignments return.
- Add permanent Worker regression coverage before rollout. Update sign-in copy, requirements and migration notes only after the maintainer chooses the coverage and write-access trade-off. No production data, live sign-in or GitHub authorization changes were used for this research.

[multiple]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#creating-multiple-tokens-for-oauth-apps
[lifetime]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#expiring-access-tokens
[flow]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#web-application-flow
[refresh]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#refreshing-an-access-token-with-a-refresh-token
[settings]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps#directing-users-to-review-their-access
[scope]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps
[user]: https://docs.github.com/en/rest/users/users#get-the-authenticated-user
[email]: https://docs.github.com/en/rest/users/emails#list-email-addresses-for-the-authenticated-user
[org]: https://docs.github.com/en/organizations/managing-oauth-access-to-your-organizations-data/about-oauth-app-access-restrictions
[stars]: https://docs.github.com/en/rest/activity/starring#list-repositories-starred-by-the-authenticated-user
[named]: https://docs.github.com/en/rest/activity/starring#list-repositories-starred-by-a-user
[pages]: https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api
[graph]: https://docs.github.com/en/graphql/guides/forming-calls-with-graphql
[field]: https://docs.github.com/en/graphql/reference/repos#object-repository
[check]: https://docs.github.com/en/rest/apps/oauth-applications#check-a-token
[delete]: https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-token
[grant]: https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-authorization
[errors]: https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api
[app]: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
[compare]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps
[provider]: https://unpkg.com/@better-auth/core@1.7.32/dist/social-providers/github.mjs
[url]: https://unpkg.com/@better-auth/core@1.7.32/dist/oauth2/create-authorization-url.mjs
[parser]: https://unpkg.com/@better-auth/core@1.7.32/dist/oauth2/utils.mjs
[signin]: https://unpkg.com/better-auth@1.7.32/dist/api/routes/sign-in.mjs
[account]: https://unpkg.com/better-auth@1.7.32/dist/api/routes/account.mjs
[state]: https://unpkg.com/better-auth@1.7.32/dist/oauth2/state.mjs
[validate]: https://unpkg.com/better-auth@1.7.32/dist/state.mjs
[callback]: https://unpkg.com/better-auth@1.7.32/dist/api/routes/callback.mjs
[link]: https://unpkg.com/better-auth@1.7.32/dist/oauth2/link-account.mjs
