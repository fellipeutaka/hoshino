# MCP authorization

Hoshino authorizes agents with Better Auth's OAuth provider, running as a second Better Auth instance that serves only the OAuth endpoints. Browser sign-in keeps its own instance and configuration. This document records why, what was verified and what is still missing. It covers tickets [#105](https://github.com/fellipeutaka/hoshino/issues/105), [#106](https://github.com/fellipeutaka/hoshino/issues/106) and [#107](https://github.com/fellipeutaka/hoshino/issues/107). The [authorization ADR](adr/0003-agent-authorization.md) defines the permissions.

The feature defaults to off. Production builds accept `HOSHINO_MCP_RELEASE=off`, `read` or `write`. See [release controls and blockers](mcp-release.md). The following switches apply only in development.

| Variable | Effect of `1` |
| --- | --- |
| `HOSHINO_MCP` | Serves agent endpoints, approval pages and setup instructions. |
| `HOSHINO_MCP_WRITES` | Also lets users grant `tags:write` and lets agents use it. |

## Decision

| Concern | Choice |
| --- | --- |
| Transport | `@modelcontextprotocol/server` 2.6.0 at `/mcp`. A new server per request, no session ID, no state in the isolate. |
| Authorization server | `@better-auth/mcp` 1.7.32 in `src/server/mcp/authorization-server.ts`. |
| Client registration | Dynamic registration, public clients only, PKCE with S256. |
| Access tokens | Opaque, 15 minutes, bound to `/mcp`. |
| Renewal | Rotating refresh tokens. Each renewal restarts a 90-day window. |
| Live grant | One `oauth_consent` row per client and user. Every token references it with `ON DELETE CASCADE`. |

`/mcp` reads the token, its grant and its client from D1 in one query per request. Deleting the grant deletes its tokens. A request-local adapter captures the ID of the consent the provider actually created or updated. The code carries that ID as its reference. Redemption checks it against the live grant, and both token types reference that exact grant by foreign key. Neither a pending code nor an in-flight token insert can switch to a replacement grant. The short-lived session row only proves browser approval and can serve several independent clients. Revoked codes are unusable immediately and age out of AuthStorage within their ten-minute lifetime. Account deletion sweeps them and blocks late writes using the approval start time and the session cutoff.

## Permission rules

`src/config/mcp-permissions.ts` defines dependencies shared by consent and `src/server/mcp/scopes.ts`. The server applies them when the user approves and again on every request.

| Permission           | Also needs                        |
| -------------------- | --------------------------------- |
| `stars:read`         | Nothing. Every connection has it. |
| `stars:read:private` | `stars:read`                      |
| `tags:read`          | `stars:read`                      |
| `tags:write`         | `tags:read`                       |

- **Approval:** The server refuses an approval that omits its scopes, misses a needed permission or includes one that is unknown, disabled or not requested. The provider alone would read missing scopes as approval of everything.
- **Without `stars:read` there is no connection.** The server refuses the approval. A client that drops it while renewing gets 403 `insufficient_scope` from `/mcp`. Every tool can therefore rely on it.
- **Requests for `tags:write`** also ask for `tags:read`, so the approval page can show both.
- **Current access** is what the token was issued with, limited to what the user last approved and this release enables. Approving fewer permissions also narrows tokens issued earlier.
- **Turning writes off** removes `tags:write` from discovery, new requests and existing connections. The stored approval stays, so turning writes on again restores it only where the user had granted it. The `scope` in a token response can still name it meanwhile.

The 401 challenge names every enabled permission so clients can request the optional ones. Only public stars are selected by default. A 403 for a token missing the required permission still names only `stars:read`. The authorization metadata omits the provider’s unsupported introspection endpoint.

## Expiry and cleanup

A connection expires 90 days after its last renewal. Access tokens last 15 minutes, so the last request can be up to 15 minutes later than that renewal. Approving the same client after expiry creates a connection with a new ID.

**We keep the 30-second retry window for renewals.** Without it, a lost response or two processes sharing one credential would look like theft and end the connection. Within the window, the old token only returns the response already issued. After it, reusing the token ends the connection. A thief gains the same tokens the client has, and the next reuse exposes the copy. Revocation still applies at once because the retry data is deleted with the grant.

The Worker runs cleanup hourly at minute 17 UTC even with agent access off. Registration requests, token requests and opening Activity also trigger background cleanup at most hourly per Worker isolate. Access checks never depend on cleanup. Authorization cleanup commits separately before [bounded history cleanup](mcp-limits.md#activity-and-cleanup). The table gives expiry rules. Physical erasure can take several runs.

| Data | Removed |
| --- | --- |
| Connections nothing can renew | At the next cleanup, once an hour has passed since approval or renewal |
| Access tokens and approval records | After they expire |
| Rotated refresh tokens | After their own 90 days, because recognizing one again is what detects a copy |
| Retry data, which contains the next tokens in encrypted form | After the 30-second window |
| Clients no signed-in user ever answered | After 7 days without an authorization attempt |
| History of agent changes and results kept for retries | 30 days after the change |
| Batch previews | On use, changed impact or revocation, or with the next preview or cleanup after five minutes |
| Saved selections for large changes | At completion, with the connection or during cleanup after 24 hours |
| Requests to rename or delete a tag | 30 days after the agent asked, or with the connection |
| The affected repositories stored with such a request | When an assignment changes, the user answers or cleanup runs after expiry. Approval records affected repositories separately in 30-day owner history |
| Other clients without a connection | A year after a user last answered them or they last received tokens |

The last rule is long because Claude Code keeps its client ID after losing access. In a rehearsal it could not reconnect once that ID was gone. Codex registers again each time.

Account deletion removes grants, tokens, approval records, waiting requests, saved selections and the history of agent changes in D1 and unredeemed codes in AuthStorage.

## Connected apps

Users set up, inspect and revoke connections at `/settings/connections`. The signed-in library and privacy policy link to it even during rollback. The page lists paused permissions separately. With agent access off, setup disappears while revocation, Activity, repository details and undo remain available.

- **Session binding:** The page sends the ID of the session it shows with every request. The server answers 403 if the browser has changed session since, so one account never sees or revokes another's connections.
- **Revocation** deletes the grant and keeps the client, because Claude Code reconnects with its earlier ID. Revoking a connection that is already gone succeeds.
- **Last use** is the time of the last request `/mcp` accepted. It is written in the background, at most every 15 minutes per connection, so it can be that far behind. An active client already writes a renewal that often. Renewing alone does not count as use, and neither does a refused request.
- **Activity** lists what agents changed in the last 30 days and lets the user undo it, including after revocation. See [how changes are recorded](adr/0004-agent-tag-changes.md#how-it-is-stored).
- **Requests that need an answer** have their own page at `/settings/confirmations/<id>`, bound to the session in the same way. Another account gets the same answer as for a link that does not exist. See [how confirmation works](adr/0004-agent-tag-changes.md#how-confirmation-works).
- **No GitHub requests:** The page reads only Hoshino's own data and never starts a sync.

These are the setup commands the page shows:

| Client | Add the server | Sign in |
| --- | --- | --- |
| Codex | `codex mcp add hoshino --url <MCP URL>` | Starts on its own after adding. Later, `codex mcp login hoshino`. |
| Claude Code | `claude mcp add --transport http --scope user hoshino <MCP URL>` | `claude mcp login hoshino`, from a terminal |

The rehearsal below runs these commands except `codex mcp add`, which opens the default browser. It adds the URL and two [tool approvals](mcp-release.md#reproduce-locally) in a temporary Codex home.

## Why not the documented setup

The provider refuses to start with secondary storage unless `session.storeSessionInDatabase` is on. We ran Hoshino's existing sign-in, storage and account deletion suites with that option on the existing auth instance. The numbers are D1 queries per request.

| Setup | Returning sign-in | Session check | Sign-out | Existing suites |
| --- | --- | --- | --- | --- |
| Before this change | 4 | 0 | 1 | Pass |
| `storeSessionInDatabase` | 5 | 0 | 3 | **2 deletion tests fail** |
| With `preserveSessionInDatabase` | 5 | 0 | 3 | Pass |

**The failing guarantee is session revocation.** When AuthStorage has no entry, Better Auth reads the session from D1 and skips the revocation cutoff. A browser signed out by an account deletion that did not finish became signed in again.

`preserveSessionInDatabase` turns the fallback off and restores the guarantee. We rejected it for the shared instance because every user would pay for it:

- D1 keeps the session token, IP address and user agent after sign-out.
- Browser sign-out revokes agent access tokens, according to the provider source.
- Sessions created before the change have no D1 row, so they could not approve an agent until the user signs in again.

The second instance avoids all three. It uses `preserveSessionInDatabase`, reads the cookie through AuthStorage and never creates, extends or ends a session. The provider needs a session row to redeem a code, so approval writes one to `oauth_approval` with a 10-minute expiry. Its token, IP address and user agent columns stay empty.

**We rejected JWT access tokens.** The provider cannot revoke them before they expire. Checking the grant would cost the same D1 query and add a signing key.

Better Auth meets the guarantees this way, so we did not evaluate another provider.

## What was verified

`pnpm run test:mcp` and `pnpm run test:connections` run the built Worker in Miniflare with migrated, isolated D1, SQLite-backed AuthStorage and a simulated GitHub.

| Guarantee | Result |
| --- | --- |
| Discovery from a 401, registration, PKCE, approval, denial and a tool call | Pass |
| Sign-in resumes the same request. Approval fails if the session changed or ended. | Pass |
| A request resumed under another account connects only the account that approves it | Pass |
| Two owners with the same two clients keep separate access through revocation and account deletion | Pass |
| The permission rules hold on approval, renewal and every request | Pass |
| Turning writes off and on applies to existing connections and pending requests | Pass |
| Connections end after 90 days without renewal, and use restarts the window | Pass |
| A renewal can be retried for 30 seconds. Later reuse ends the connection. | Pass |
| Cleanup removes only unusable data and spares a renewal in progress | Pass |
| Tokens are bound to `/mcp`. Session cookies, GitHub tokens and refresh tokens are refused there. | Pass |
| Agent tokens do not open the web API | Pass |
| Access and renewal continue after browser sign-out | Pass |
| Revocation blocks the next request and renewal without affecting another client, including when they race | Pass |
| Connected apps lists and revokes only the connections of the session it shows | Pass |
| Connected apps works by keyboard at phone width and sends nothing to GitHub | Pass |
| Last use follows accepted requests and is written at most every 15 minutes | Pass |
| Account deletion blocks access, renewal and unredeemed codes. Signing in again restores nothing. | Pass |
| Responses are `no-store` and `noindex`. The retired host answers 410. | Pass |
| With agent access off, discovery, OAuth, MCP and confirmations return 404 while owner recovery works | Pass |

See the [release rehearsal](mcp-release.md) for current compatibility evidence and launch blockers.

### Codex and Claude Code

`pnpm run rehearse:mcp` drives the installed clients against the built Worker. Each gets a temporary home and an empty keychain stub. The clients, OAuth flow, browser and MCP requests are real. GitHub and the **language model are stubs**, so no account is involved.

Set `HOSHINO_TEST_CHROMIUM` to a Chromium executable if Playwright's matching version is not installed. CI does not run this script.

Results from December 29, 2026:

| Behavior | Codex 0.180.0 | Claude Code 2.1.358 |
| --- | --- | --- |
| Registration | Dynamic, public | Dynamic, public |
| Callback | `http://127.0.0.1:<port>/callback` | `http://localhost:<port>/callback` |
| MCP protocol | 2025-06-18 with `initialize` | 2026-07-28 with `server/discover` |
| Permissions offered in the read release | Public stars, private stars and tags | Public stars, private stars and tags |
| Accepts a smaller grant (`stars:read` and `tags:read`) | Yes | Yes |
| After a denial | Registers again and asks once more, then fails | Fails with `access_denied` |
| Calls all eleven tools including status after both browser approvals | Yes | Yes |
| Renews after sign-out and expiry | Yes | Yes |
| After revocation | Renewal gets `invalid_grant` and the tool is unavailable | Renewal gets `invalid_grant` and the tool is unavailable |
| Reconnects after revocation | Yes, with a new registration | Yes, with its earlier client ID |

The two clients speak different protocol revisions, so the endpoint must keep serving both. This sanitized trace shows Claude Code renewing. Expiry was simulated by aging the stored token.

```text
401 POST /mcp                          server/discover
200 GET  /.well-known/oauth-authorization-server/api/auth
200 POST /api/auth/oauth2/token        refresh_token
200 POST /mcp                          server/discover
200 POST /mcp                          tools/list
200 POST /mcp                          tools/call
```

Codex renews the same way:

```text
401 POST /mcp                          initialize
200 POST /api/auth/oauth2/token        refresh_token
200 POST /mcp                          initialize
202 POST /mcp                          notifications/initialized
200 POST /mcp                          tools/list
200 POST /mcp                          tools/call
```

## Limits

- **Not deployed.** The checks used workerd locally, not Cloudflare's network, and no real GitHub or model account.
- **No Client ID Metadata Documents.** Better Auth requires a transport that pins the resolved address, which `fetch` on Workers cannot do. MCP now prefers these documents over dynamic registration.
- **Open registration.** Anyone can register a client and choose its name. Better Auth limits this to 5 per minute per IP address in production. Codex registers on every sign-in. Cleanup bounds how long unused clients stay.
- **Cleanup can fall behind.** Verify the scheduled trigger and shared D1 headroom. Expired data grants nothing and is never shown.
- **Forgotten client IDs.** Claude Code cannot reconnect with an ID that cleanup removed. The user has to clear its Hoshino sign-in first.
- **Failed account deletion** signs out browsers but keeps agent connections, because the account still exists.
