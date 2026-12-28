# Can Hoshino drop GitHub OAuth `repo`?

**Decision for 2026-12-28 · GitHub.com · Hoshino `f0e40c4`.** Pursue a read-only GitHub App pilot. **Do not switch production credentials under the existing promise of all stars.** Sign-in and the starred-list endpoint have a least-privilege path. Private coverage is limited to repositories accessible to both the user and the app. A user can star a private organization repository without being allowed to install an app there. No number of successful pages proves global coverage. This distinction changes [FR-001, FR-002 and FR-006](REQUIREMENTS.md) and follows from [GitHub’s user token rules][auth] and [installation rules][installing].

If the product requires every user-visible private star across arbitrary owners, the GitHub App fails that guarantee. Keep the current integration pending an explicit product decision, disclose its privilege and avoid any silent OAuth fallback. If bounded coverage is acceptable, describe it before sign-in and at sync as **public stars plus private stars you and Hoshino can both access**. Offer a way to review installations and request owner approval. Never invent a count of omitted private stars.

## Permission budget

[Hoshino currently requests](../src/server/auth.ts) `read:user`, `user:email` and `repo`. [GitHub’s OAuth scope table][scope] gives `repo` read/write code and administrative capabilities. `public_repo` also grants writes and excludes private repositories. Neither email nor profile scopes grant private repository access. Dropping only `repo` from the existing OAuth flow leaves private sync without documented coverage.

Use a **GitHub App user access token** for all calls below. The starred-list endpoint excludes installation tokens. A JWT or private key is unnecessary for the web authorization, refresh and user requests listed here. Configure permissions on the app registration. Request no Contents, organization, administration, Sponsors or write permissions for this experiment. [GitHub token types][fine] · [Credentials and least privilege][best]

| Operation | Minimum documented permission or test candidate | Evidence and consequence |
| --- | --- | --- |
| `GET /user` | Authenticated user token, no additional permission | [User endpoint][user]. Use stable numeric GitHub ID. Profile email can be absent. |
| `GET /user/emails` | Account **Email addresses — read** | [Email endpoint][emails] and [permission table][fine]. Supports private email and verification for the current provider. |
| `GET /user/starred?per_page=100` | Account **Starring — read** | [Starring endpoint][starring] and [permission table][fine]. Use `Accept: application/vnd.github.star+json` for `starred_at` and `repo`. Follow every [next link][pagination]. Endpoint eligibility alone says nothing about completeness across owners. |
| `GET /user/installations` then `GET /user/installations/{installation_id}/repositories` | No additional permission for the first, repository **Metadata — read** for the second | [Installation endpoints][install]. Paginate both. Record accessible IDs and suspension/selection per installation and user. Inventory proves positive access within its scope. It cannot enumerate installations the user cannot see. |
| `GET /repos/{owner}/{repo}` and optionally `GET /user/starred/{owner}/{repo}` | Metadata — read for the former, also Starring — read for the latter | [Metadata table][fine] and [star check][check]. Compare returned repository ID, since names can change. A [masked 404][trouble] alone cannot confirm an unstar. |
| `POST /graphql` with `nodes(ids: …) { … on Repository { id hasSponsorshipsEnabled } }` | Try the same token and read permissions. Exact field access **unverified**. | [Repository schema][repos] defines the Sponsor button flag. [GitHub requires testing GraphQL permissions][permissions]. This is no request for payments or sponsor records. |

The proposed pilot for private stars needs effective **Metadata — read** for access verification. Check what registration grants implicitly and whether Metadata alone enables repository selection. GitHub [omits selection when no repository permissions are requested][installing]. Do not assume an account-only app can target private repositories or add Contents just to expose a picker. Metadata itself permits more than star listing, including some collaborator and comment lookups [listed by GitHub][fine]. Limit actual requests and storage accordingly.

**Authorization and installation are separate.** A user can authorize without installing. GitHub [documents implicit public reads][permissions] for a user token, so expect public stars even without an installation. Test that exact list and media type. For private data the owning account must grant access, the installation must include the repository, and the person must still have access. “All repositories” covers one installation. Personal installation does not cover another owner. Organization restrictions, SSO state, changes of membership and pending permissions matter. An installation alone cannot authenticate a person. [On behalf of a user][userauth] · [Installation and approval][installing] · [Permission changes][permissions]

## Better Auth compatibility

The [lockfile](../pnpm-lock.yaml) and inspected installation use Better Auth **1.7.32**. The [provider source][provider] supplies `read:user user:email` unless `disableDefaultScope: true` is set, then appends configured and per-request scopes. Replace the explicit scope list with that flag, keep the client free of requested scopes and prevent caller-supplied legacy scopes. Use the new app’s client ID and client secret, the exact `/api/auth/callback/github` URL, state and S256 PKCE. Keep the [sanitized exchange and profile wrappers](../src/server/auth.ts). GitHub uses the same authorize and token URLs. Leave expiring tokens enabled. The optional `offline_access` forces expiration and grants no resource permissions. A returned empty `scope` is expected. [GitHub web flow][auth] · [Refresh contract][refresh]

After a successful profile lookup, the provider also calls the email endpoint. If profile email is empty it picks the primary email or the first entry. Verification comes from the matching list entry. The [callback][callback] requires an email for sign-in. Do not infer verified identity from a nonempty address. Define an explicit verified-email policy, fail safely when required verification is unavailable, and never transfer a private library by matching email alone. [GitHub recommends stable IDs and access revalidation][best].

**Offline evidence.** In a disposable export of `f0e40c4`, I used the installed provider, Hoshino’s actual auth plugin, Worker RPC, isolated D1 migrations and SQLite-backed AuthStorage. All GitHub calls were mocked. The run used synthetic credentials and local storage only. The scratch changes stayed outside the branch.

- Adapt [the fixture](../tests/fixtures/github-auth.ts) and [OAuth suite](../tests/github-oauth.test.ts) by disabling default scopes, removing explicit scopes, checking absent `scope`, present state and `S256`, returning `email: null` plus a verified primary address, and supplying empty scope with lifetimes of 28,800 and 15,897,600 seconds. Check both stored expiries on sign-in and rotation. Run `vitest run tests/github-oauth.test.ts` under [the Worker config](../vitest.config.ts).
- **12 existing cases passed** with these substitutions, including encrypted sign-in, rotated credentials, blocked browser token routes and synthetic public/private REST plus GraphQL sync. **Seven extra scratch cases passed**, for 19 total. Missing email plus a denied email list failed sign-in. An unverified primary created an unverified user. Reconnecting the same GitHub ID preserved the local account and its old `repo` scope string despite the new empty scope, consistent with [Better Auth’s sign-in update][linkAccount]. Never use stored scope as evidence of the current grant.
- Two more cases reproduced the missing-private-row behavior below. The remaining two showed REST `401` and a rejected refresh returning RPC `500`. [The router](../src/server/router/stars.ts) maps a known reconnect error to `412`, but these upstream failures currently take other paths. The mocks establish application behavior under supplied responses. They cannot establish which repositories or GraphQL fields GitHub will actually return.

## Why reconciliation must change first

[The adapter](../src/server/stars/manual-sync-adapters.ts) collects REST pages, enriches up to 100 node IDs per GraphQL batch, and sets `partial` for missing sponsor data, errors or unknown template/mirror attributes. [Manual sync](../src/server/stars/manual-sync.ts) passes `!partial` as the authority to mark every missing active row for that local user unstarred in the D1 batch. [Lists and facets](../src/server/router/stars.ts) only check local user and `isStarred` for library membership.

In both scratch cases, the first sync stored a public and a private star. The next simulated `200` returned just the public star, with all REST attributes present. The omitted private row retained its ID and name in D1 in both cases.

| Second response | Current result observed in D1 | Proposed behavior after loss of access |
| --- | --- | --- |
| Public sponsor node present | `partial=false`, private `isStarred=false`, an unsupported unstar inference | Hide immediately, record access unknown, preserve only permitted recovery data |
| Public sponsor node missing | `partial=true`, private `isStarred=true`, still eligible for reads | Same visibility decision, record sponsor data as unknown |

The [offline logic demo](../src/server/stars/github-permissions.prototype.html) models the proposed policy. Open the file directly. I drove all 26 steps across six scenarios in jsdom, including access restoration, a simulated unstar, a rate limit, a late result, revocation and deletion. The reader view withheld the private item while excluded or disconnected. This demonstrates one account and one private repository in memory. It does not enforce access, coordinate concurrent Workers or establish a retention period.

### Proposed sync contract

1. **Bind each sync to a specific GitHub identity and access version.** The [current account source](../src/server/stars/manual-sync-adapters.ts) chooses the most recently updated connected row, and [tests](../tests/github-oauth.test.ts) allow two GitHub IDs for one local user. [Stars](../src/db/schema.ts) lack upstream account and installation provenance. Store the source user, owner and installation IDs. Quarantine ambiguous legacy data until verified. Never silently switch accounts on refresh failure.
2. **Separate authorization from the saved snapshot.** Check access at authentication and before serving protected data, revalidate organization access routinely, and deny stale or uncertain access. Apply the same server predicate to rows, search, totals, facets, [tag operations](../src/server/tags/star-tag.ts) and caches. Invalidate affected reads on access loss even if sync fails. Include public-to-private changes and transfers. This requires revisiting [existing reconnect browsing](github-oauth-rollout.md).
3. **Separate page completion, access coverage and enrichment.** Stage all pages. On malformed data, a broken page chain, transport error or rate limit, preserve the previous snapshot and assignments, honor retry timing and retry manually. Treat a missing node, GraphQL errors or unavailable attributes as unknown, never false. Report enrichment separately from limited coverage. [NFR-003](REQUIREMENTS.md) · [GitHub errors][trouble]
4. **Commit only within a verified boundary.** Upsert authorized results by stable ID. For missing rows, require complete pagination, unchanged access and positive contemporaneous proof of access to the same repository before inferring an unstar. Confirm ambiguous cases later, including pagination drift. With missing proof, even an empty `200` must never clear the whole library. Hide unverified rows, keep any permitted tag recovery link inaccessible and bounded, and restore only after fresh verification. Discard stale results if account, grant or selection changes before the atomic write. Serialize concurrent syncs per account.
5. **Keep star sync manual.** Access checks and invalidation must never import stars. Specify this distinction in [BR-001 through BR-003](BUSINESS-RULES.md) before rollout. Do not present a limited result as complete.

## Token, privacy and deletion lifecycle

- **Refresh.** GitHub’s [default eight-hour access and six-month refresh tokens][refresh] rotate together. Both old values stop working after refresh. [Better Auth][account] decrypts and refreshes within five seconds of access expiry when a refresh token exists, then persists the pair and dates. Serialize refresh per account across Workers and guard writes against revocation. Treat network failures as transient. On definitive invalid credentials, block protected reads, clear unusable credentials and prompt reconnect. Distinguish [rate limits and permission errors][trouble] from revocation. Keep [encrypted server-only tokens, no account cookie and blocked token routes](github-oauth-rollout.md). Redact credentials, email lists, payloads and private metadata from logs.
- **Revocation.** Verify [webhook signatures][validate] and process deliveries idempotently. On `github_app_authorization` stop API use for that identity, invalidate credentials and dependent sessions. On `installation.deleted`, suspension or `installation_repositories.removed` invalidate affected coverage across users. An all-to-selected change can have an empty removed list. Recheck the whole affected installation. Reauthorization and installation restoration require fresh access checks. [Webhook contracts][webhooks] · [Failed deliveries are not automatically retried][redeliver]. Webhooks alone cannot protect cached data.
- **Privacy.** [GitHub’s acceptable use policy, section 8][apiTerms] requires authorized use, reasonable security and prompt responses to removal requests. [GitHub recommends self-service deletion for users and organization owners][best]. Explain collected identity, email, private metadata, tags, purpose, hosting and retention before consent. Minimize fields. Define a short, disclosed recovery window for hidden assignments and purge unnecessary metadata. Delete on request without waiting for retention expiry. No GitHub-mandated duration is assumed here.
- **Separate sign-out, disconnect and erasure.** For disconnect, [delete the grant][oauth] server-side with the matching app credentials and valid user token where possible. Deleting a single token has narrower effect. Provide GitHub-side revocation guidance if unavailable, and never block local deletion on upstream failure. Authorization revocation does not uninstall the app. For erasure, authenticate the requester, stop in-flight writes, invalidate [Durable Object sessions](../src/server/secondary-storage.ts), delete scoped data and caches, and cover backups and restore procedures. [D1 cascades](../src/db/schema.ts) cover accounts, stars, tags and assignments on user deletion. Separately handle verification records and organization-scoped erasure. Do not change anyone’s stars on GitHub.

## Live gates before a rollout

Use a separate test registration and consenting test identities with known fixture IDs in a future authorized trial. Keep only sanitized status, permission headers and expected-versus-observed fixture results. Pin a [REST version][versions] and compare against Hoshino’s current unversioned calls. Capture `X-Accepted-GitHub-Permissions` where returned. [GitHub’s table][fine] describes endpoint requirements. These headers cannot prove completeness.

| Exercise | Evidence required |
| --- | --- |
| Authorize only, then install personally with selected repositories | Login with public and hidden email, verify callback identity and expiry, public star outside selection, one selected and one excluded private star. Check exact ID set, timestamps, fields and pagination over 100 items. |
| Organization installation, outside collaborator, SSO, suspension and removal | Compare expected access with both inventory calls and star pages before and after each change. Try an empty list, all-to-selected and membership loss without a webhook. Verify no stale private results or tag leaks. |
| Same GraphQL query for public, permitted private and excluded nodes | Record booleans, nulls, partial errors and denial. Disable or degrade enrichment if necessary. Do not widen permissions automatically. |
| Expiration, concurrent sync, revoked grant, stale callback, account switch and deletion | Prove one rotation, safe retry or reconnect, immediate session denial, no stale writes, isolated tags and complete deletion. Test a returning OAuth identity with the same ID and one with matching email but a different ID. |

[GitHub requires each user to migrate explicitly][migrate]. Before switching, version the grant source, prevent old credentials from being selected or refreshed under the new client, preserve validated local ownership and require reauthorization. Retire the old grant with its own client while it is still identifiable. Roll back by pausing sync and keeping protected rows hidden pending verified reconnect. Never reactivate a broad token automatically. Ship only after these gates and the bounded-coverage product decision pass.

[auth]: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app
[installing]: https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party
[scope]: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps
[fine]: https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps
[best]: https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/best-practices-for-creating-a-github-app
[user]: https://docs.github.com/en/rest/users/users#get-the-authenticated-user
[emails]: https://docs.github.com/en/rest/users/emails#list-email-addresses-for-the-authenticated-user
[starring]: https://docs.github.com/en/rest/activity/starring#list-repositories-starred-by-the-authenticated-user
[pagination]: https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api
[install]: https://docs.github.com/en/rest/apps/installations
[check]: https://docs.github.com/en/rest/activity/starring#check-if-a-repository-is-starred-by-the-authenticated-user
[trouble]: https://docs.github.com/en/rest/using-the-rest-api/troubleshooting-the-rest-api
[repos]: https://docs.github.com/en/graphql/reference/repos#object-repository
[permissions]: https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app
[userauth]: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-with-a-github-app-on-behalf-of-a-user
[provider]: https://github.com/better-auth/better-auth/blob/v1.7.32/packages/core/src/social-providers/github.ts
[refresh]: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens
[callback]: https://github.com/better-auth/better-auth/blob/v1.7.32/packages/better-auth/src/api/routes/callback.ts
[linkAccount]: https://github.com/better-auth/better-auth/blob/v1.7.32/packages/better-auth/src/oauth2/link-account.ts#L451
[account]: https://github.com/better-auth/better-auth/blob/v1.7.32/packages/better-auth/src/api/routes/account.ts#L717
[validate]: https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries
[webhooks]: https://docs.github.com/en/webhooks/webhook-events-and-payloads
[redeliver]: https://docs.github.com/en/webhooks/using-webhooks/handling-failed-webhook-deliveries
[apiTerms]: https://docs.github.com/en/site-policy/acceptable-use-policies/github-acceptable-use-policies#8-privacy
[oauth]: https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-authorization
[versions]: https://docs.github.com/en/rest/about-the-rest-api/api-versions
[migrate]: https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/migrating-oauth-apps-to-github-apps
