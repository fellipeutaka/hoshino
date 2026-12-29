# MCP authorization

Hoshino authorizes agents with Better Auth's OAuth provider, running as a second Better Auth instance that serves only the OAuth endpoints. Browser sign-in keeps its own instance and configuration. This document records why, what was verified and what is still missing. It covers [ticket #105](https://github.com/fellipeutaka/hoshino/issues/105). The [authorization ADR](adr/0003-agent-authorization.md) defines the permissions.

The feature is off. It runs only when the Worker has `HOSHINO_MCP=1`, and `cloudflare.config.ts` never binds that variable in a production build.

## Decision

| Concern | Choice |
| --- | --- |
| Transport | `@modelcontextprotocol/server` 2.6.0 at `/mcp`. A new server per request, no session ID, no state in the isolate. |
| Authorization server | `@better-auth/mcp` 1.7.32 in `src/server/mcp/authorization-server.ts`. |
| Client registration | Dynamic registration, public clients only, PKCE with S256. |
| Access tokens | Opaque, 15 minutes, bound to `/mcp`. |
| Renewal | Rotating refresh tokens. Each renewal restarts a 90-day window. |
| Live grant | One `oauth_consent` row per client and user. Every token references it with `ON DELETE CASCADE`. |

`/mcp` reads the token, its grant and its client from D1 in one query per request. Deleting the grant deletes its tokens. A renewal that races the deletion fails on the foreign key.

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

`pnpm run test:mcp` runs the built Worker in Miniflare with migrated, isolated D1, SQLite-backed AuthStorage and a simulated GitHub.

| Guarantee | Result |
| --- | --- |
| Discovery from a 401, registration, PKCE, approval, denial and a tool call | Pass |
| Sign-in resumes the same request. Approval fails if the session changed or ended. | Pass |
| Tokens are bound to `/mcp`. Session cookies, GitHub tokens and refresh tokens are refused there. | Pass |
| Agent tokens do not open the web API | Pass |
| Access and renewal continue after browser sign-out | Pass |
| Revocation blocks the next request and renewal without affecting another client, including when they race | Pass |
| Account deletion blocks access, renewal and unredeemed codes. Signing in again restores nothing. | Pass |
| Responses are `no-store` and `noindex`. The retired host answers 410. | Pass |
| With the flag off, every agent path returns 404 | Pass |

The Worker bundle grew from 929 kB to 1,192 kB gzipped.

### Codex and Claude Code

`pnpm run rehearse:mcp` drives the installed clients against the built Worker. Each gets a temporary home and an empty keychain stub. The clients, OAuth flow, browser and MCP requests are real. GitHub and the **language model are stubs**, so no account is involved.

Set `HOSHINO_TEST_CHROMIUM` to a Chromium executable if Playwright's matching version is not installed. CI does not run this script.

Results from December 29, 2026:

| Behavior | Codex 0.180.0 | Claude Code 2.1.358 |
| --- | --- | --- |
| Registration | Dynamic, public | Dynamic, public |
| Callback | `http://127.0.0.1:<port>/callback` | `http://localhost:<port>/callback` |
| MCP protocol | 2025-06-18 with `initialize` | 2026-07-28 with `server/discover` |
| Requested scopes | All four and `offline_access` | All four and `offline_access` |
| Accepts a smaller grant (`stars:read`) | Yes | Yes |
| After a denial | Registers again and asks once more, then fails | Fails with `access_denied` |
| Calls a tool with the granted token | Yes | Yes |
| Renews after sign-out and expiry | Yes | Yes |
| After revocation | Renewal gets `invalid_grant` and the tool is unavailable | Renewal gets `invalid_grant` and the tool is unavailable |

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
- **Open registration.** Anyone can register a client and choose its name. Better Auth limits this to 5 per minute per IP address in production. Codex registers on every sign-in, so unused clients accumulate.
- **No cleanup yet.** Expired tokens stay in D1 until their connection ends.
- **Ended connections stay listed.** If a client revokes its own token, the grant remains without usable tokens.
- **Refresh retries.** For 30 seconds a rotated refresh token returns the same response again, so a lost response does not end the connection. Someone who stole the token could use the same window.
- **Extra metadata.** Discovery names an introspection endpoint that Hoshino does not serve.
- **Failed account deletion** signs out browsers but keeps agent connections, because the account still exists.
- **Provisional surface.** The approval page can grant only `stars:read`, and `get_connection` is the only tool.
