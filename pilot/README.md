# Local GitHub authorization pilot

Run from the repository root after `pnpm install --frozen-lockfile`.

- `pnpm test tests/github-pilot.workers.test.ts` runs the HTTP scenarios in Workers with isolated D1 and synthetic GitHub responses.
- `pnpm run pilot --smoke` bundles the standalone Worker, initializes a temporary local D1 database, checks the page and authorization redirect with fake settings, and exits without following the redirect.
- `pnpm run pilot` starts the interactive pilot at `http://127.0.0.1:8749`. Use a dedicated browser profile, consenting test accounts and a separate development registration. Close other local servers that could receive loopback cookies.

Register exactly `http://127.0.0.1:8749/callback`. Create the ignored file `pilot/.dev.vars` locally, with restrictive file permissions. Use a fresh 32-byte random key encoded as 64 hex characters. The runner reads this file only. It has no deploy command, production bindings or Better Auth routes.

```dotenv
PILOT_DEVELOPMENT_ONLY=yes
PILOT_MODE=oauth
PILOT_CLIENT_ID=<development client ID>
PILOT_CLIENT_SECRET=<development client secret>
PILOT_KEY=<random hex key>
```

For `oauth`, use a development OAuth App. For `app`, restart with a development GitHub App client ID and secret. Verify read-only Starring, Email addresses and effective Metadata at registration. Grant no Contents or write permissions. The server expects user tokens, checks for empty OAuth scopes and filters private results against accessible repositories from active installations. GitHub's empty scope string cannot prove account-level permissions. An installation grants a separate level of access from user authorization.

Sign in and choose **Sync stars**. Try search, language filtering and comma-separated tags. **Enable private stars** starts another authorization. Sync again to see newly verified stars. For the App this is a local opt-in to use installation coverage. OAuth requests exactly `repo` for this second credential. Reconnect with the same GitHub account. A failed private grant leaves the prior library intact. **Disable private stars** removes the local private token pair and protected snapshot before attempting single-token revocation. Review GitHub settings for earlier authorizations, rejected callbacks, failed remote cleanup or a full reset. Revoking the grant invalidates public tokens too.

## Storage and limits

Each run uses disposable Miniflare D1. Stop the process to discard the pilot database. No server-side session cache is used. Sessions last 24 hours and logout deletes the current session. Challenges expire after five minutes. Every manual sync checks identity and permissions, then replaces one small JSON snapshot atomically under a session and version check. Use modest fixtures within the D1 row size limit. Interrupted pagination retains the prior snapshot. A masked denial hides private results. Missing rows leave no visible repository metadata or tag links and never establish an unstar. Public results last until the next successful sync or shutdown. Private evidence expires 15 minutes from the start of the verified page scan. External losses can go undetected within that window. Tag assignments remain until edited or shutdown and resurface only for positively returned repositories.

Responses use `no-store`. The page clears its data when hidden, on local logout or disable, and at evidence expiry. Same-profile tabs use BroadcastChannel. Another browser sees local revocation on its next request. No webhooks or cross-device push are configured. Sign-out and shutdown do not revoke GitHub authorizations. Remove test grants and installations after authorized trials.

The legacy migration is an isolated rehearsal in the Worker suite. It seeds synthetic tables from the current migrations, then executes `pilot/legacy.sql` with the development client ID bound to the statement. Only unambiguous GitHub IDs, local owners and tag links by repository ID transfer. The source tables and legacy credentials remain outside the pilot authorization path. Never load real cutover data here. Roll back by stopping the process and discarding local state. Require fresh consent for any new run. See the [decision and coverage plan](../docs/github-access-pilot.md).
