# GitHub access pilot · #49

**Decision for [FR-001 and FR-002](REQUIREMENTS.md) — no-go for production.** Continue local evaluation of public-first OAuth and a read-only GitHub App. All evidence in this change uses simulated GitHub responses. Neither registration has been tested with consenting users. The released sign-in still requests `repo`. Do not use the proposed copy below for that release.

| Requirement | Proposed behavior | Release gate |
| --- | --- | --- |
| FR-001, sign-in | Request exactly `read:user user:email`. Keep private OAuth separate and optional. | Demonstrate a narrow token after previous broad consent. Decide whether to offer a write-capable private option at all. If writes are unacceptable, offer public only or the read-only App after validation. |
| FR-002, manual sync | Import verified public stars by default. Include verified private stars only within the approved account and grant. Keep the manual trigger and atomic snapshot. | Verify private-profile visibility, pagination and organization restrictions. Approve the narrower promise. Neither integration can promise every private star. |

[Progressive OAuth research](https://github.com/fellipeutaka/hoshino/blob/bb8c835b11133751b776b856a50af3e12322ed08/docs/github-progressive-oauth-research.md) and its [walkthrough](https://github.com/fellipeutaka/hoshino/blob/bb8c835b11133751b776b856a50af3e12322ed08/src/server/stars/github-progressive-oauth.prototype.html) explain separate credentials, stale refresh material and consent. [GitHub App research](https://github.com/fellipeutaka/hoshino/blob/2deea5b39896ce87ff6cd65e9eac061d22ba403d/docs/github-permissions-research.md) and its [walkthrough](https://github.com/fellipeutaka/hoshino/blob/2deea5b39896ce87ff6cd65e9eac061d22ba403d/src/server/stars/github-permissions.prototype.html) explain installation limits and lost visibility. Both walkthroughs are synthetic.

## What runs locally

Start with the [pilot instructions](../pilot/README.md). `pnpm run pilot --smoke` uses fake settings and stops before contacting GitHub. The interactive pilot is a separate loopback Worker. It has its own authorization endpoints and disposable D1 database. The production app's Better Auth handler, sessions, library, exports and migrations are outside this experiment. The pilot does not test a production Better Auth upgrade.

The interactive library uses `GET /user/starred`. The two-route comparison below runs separately with synthetic responses. A live comparison will require running the measurement inside the development server with an independently verified token. Never extract a token into a browser, command line or report.

## Proposed sign-in and privacy copy

**Sign in with GitHub** — Share your profile and email to organize public stars. Hoshino requests no repository write permission at sign-in. Choose Sync to fetch stars. Signing in never starts a sync.

**Enable private stars** — GitHub's `repo` permission allows reading and writing code and managing repository resources within your access. Hoshino checks your identity and reads your stars, repository metadata, star dates and sponsorship eligibility. It does not read files, change stars or write to repositories. Organization policies may limit which stars appear. You can keep using public stars without granting this permission.

**Read-only GitHub App** — Share read access to stars, email addresses and repository metadata. Private stars depend on access shared by you and the installation for each owner. You may need organization approval. An installation for all your own repositories does not include another owner's repositories.

**What this trial stores** — Your browser receives an HTTP-only session cookie. The local Worker checks your verified primary email and stores your numeric GitHub ID, encrypted credentials, repository metadata and tags in temporary storage. A session lasts up to 24 hours. Public results remain until replaced or the trial ends. Private results are available for up to 15 minutes from the start of each verified scan. If your GitHub access changes elsewhere, results may remain visible during that window. Another browser sees a local disable on its next request. Sync manually to check again.

When access expires, Hoshino hides protected data. Hidden tag assignments stay in local storage until the trial ends and can reappear only after a sync verifies access to the same repository. Stopping the local Worker discards its database. Files you exported remain on your device. Remove them after testing.

**Turn off private stars** — Hoshino blocks private access locally. [Deleting one token](https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-token) leaves other tokens and the authorization in place. If cleanup fails or you want a full reset, [review authorized apps on GitHub](https://github.com/settings/applications). [Revoking the authorization](https://docs.github.com/en/rest/apps/oauth-applications#delete-an-app-authorization) invalidates public access too. Sign back in with the same GitHub account. Signing out ends your session. It does not erase your library or remove GitHub permissions.

## Reproduce the coverage comparison offline

Run `pnpm test tests/github-coverage.workers.test.ts`. The Worker supplies synthetic responses for both [star endpoints](https://docs.github.com/en/rest/activity/starring) with the same bearer token and the login from `GET /user`. The comparison checks the numeric subject and OAuth scope header before testing the star media type, ISO `starred_at`, page chain, visibility and GraphQL `hasSponsorshipsEnabled`. Only recognized fixtures from successful routes qualify for enrichment. The report uses fixture positions and HTTP status codes. It contains no repository IDs, names, profile, credentials or upstream messages.

| Simulated replies | Authenticated route | Named route |
| --- | --- | --- |
| Public OAuth, public profile | Public A | Public A |
| Public OAuth, hidden email, restricted profile | Public A on page two. Private, internal and unknown rows excluded | Empty |
| Private OAuth | Public A and private B | 403 |
| OAuth or App user token with a masked denial | 404 | Public A |
| App user token, no installation | A | A |
| Selected personal repositories | A, B | A, B |
| All personal repositories | A, B, C | A, B, C |
| Also approved by the organization | A, B, C, D | A, B, C, D |
| Installations removed | A | A |

These are test inputs and observed handling. The mocks supply each installation's result set. They cannot establish which repositories GitHub will return. The synthetic sponsor flag for A is false. Missing nodes remain unknown. A malformed timestamp or broken next link invalidates that route. An empty successful response supplies no evidence of an unstar.

## Development verification still required

Use two new development registrations, disposable local storage, consenting test accounts and a test organization. Never reuse production credentials, databases, exports or the operator's GitHub CLI token. Keep fixture IDs local. Record only the test case, requested and effective permission names, sanitized status, page counts, fixture aliases, timestamp validity and sponsor booleans or unknown. Keep authorization codes, cookies, request bodies, emails, URLs with queries and private metadata out of logs, screenshots and reports.

1. Use a public and a private profile, a hidden verified email, over 100 public stars, two private personal stars and a private organization star. Keep the same stable IDs across runs. Verify the account with `GET /user` and the email list when authorized. Compare both routes for the same authenticated user in each case. Check all pages and GraphQL independently.
2. With the [development OAuth App](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps), try first and repeat login, previous broad consent, explicit narrow login, denial, smaller grants, account switching, opt-in and downgrade. Compare exact exchanged and checked scopes with `X-OAuth-Scopes`. Test organization restrictions and SSO. Verify access and refresh rotation, failed renewal, single-token deletion, failed cleanup and full revocation against both credentials. Reconnect with the same ID.
3. Use a [GitHub App user token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) with read-only Starring, Email addresses and effective Metadata. Check registration permissions before authorization. An empty OAuth scope string cannot establish them. Request no Contents or writes. Repeat every App row above. Compare paginated `/user/installations` and `/user/installations/{id}/repositories` with star visibility. If selection is unavailable, record that limitation. Test removal, suspension and loss of membership. Never add permissions to improve a result.
4. Retry with two sessions, stale callbacks and delayed sync or refresh responses. Check tags, counts, search, filters and exports before and after access loss. Check that only fresh verification restores eligible assignments. Revoke test authorizations, remove test installations and discard local data.

## Rollout and recovery

Keep the [current OAuth safeguards](github-oauth-rollout.md) in force. Before any future cutover, approve the permission budget, access lifetime, retention and deletion policy, update requirements and verify the public disclosures against the selected implementation. Pause writes and inventory links by provider, numeric subject and local owner. Quarantine ambiguous mappings. Preserve owners, repository IDs and eligible tag links. Retire broad credentials and pending authorizations, including refresh material and expiries, under their original registration. Require fresh narrow sign-in and independent private consent.

For rollback, disable both pilot entry points, stop sync and refresh, invalidate sessions and pending authorizations, and keep protected rows hidden. Restore only verified ownership and eligible library data. Never restore a backup's active tokens or route users back through broad sign-in automatically. Require same-account reconnect before resuming.
