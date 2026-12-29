# MCP release and rollback

**December 29, 2026 · Keep access off.** The local rehearsals for [#113](https://github.com/fellipeutaka/hoshino/issues/113) and [#122](https://github.com/fellipeutaka/hoshino/issues/122) used synthetic accounts. No deployment took place. Cloudflare HTTPS compatibility, deployed CPU and shared capacity remain launch blockers.

## Release controls

Set `HOSHINO_MCP_RELEASE` when building. Only these values are valid.

| Value | Agent access | Worker bindings set to `1` |
| --- | --- | --- |
| Unset or `off` | No discovery, authorization, renewal, confirmation or MCP calls | Neither |
| `read` | OAuth and [five read tools](mcp.md#reading-the-library) | `HOSHINO_MCP` |
| `write` | All eleven tools, subject to each grant | `HOSHINO_MCP` and `HOSHINO_MCP_WRITES` |

Production builds ignore the two development switches of the same names. We checked the generated bindings in each mode with both development switches set, including the unset default, and verified that an invalid release fails the build. [Rate settings](mcp-limits.md) never grant access. The authenticated owner's controls and hourly cleanup remain available in every mode.

## Reproduce locally

Use the synthetic environment from [CI](../.github/workflows/ci.yml). Leave deployment credentials, database IDs and exports out of the checkout. Run from the project root after installing dependencies. The suites override the built Worker's bindings to exercise several releases against the same isolated, migrated D1 and SQLite-backed AuthStorage.

```sh
pnpm run build
pnpm run test:domain
pnpm run test:sync
pnpm run test:mcp
pnpm run test:connections
pnpm run test:analytics
pnpm run rehearse:mcp
pnpm run measure:mcp
```

Repeat the [activated analytics check](web-analytics.md) separately with a synthetic token and a local copy of the pinned script. Restore the default build afterwards.

The client rehearsal requires both CLIs, Python 3 and Chromium. Each client gets a fresh temporary home, a keychain stub, synthetic GitHub and a local model that requests tools in order. The clients handle OAuth and Streamable HTTP themselves over loopback. The browser follows confirmation links only on that local origin.

- Codex gets the server URL directly in its temporary configuration because its add command opens the default browser. Noninteractive Codex skipped `unassign_tags` and `delete_tag` until the rehearsal explicitly approved those two destructive tools in that home.
- Claude Code runs its add command and gets an allowlist of the eleven tools. Both clients still need the user's Hoshino permissions and separate browser approvals for global changes.

### Sanitized results

| Step | Codex 0.180.0 | Claude Code 2.1.358 |
| --- | --- | --- |
| Discovery | `initialize`, 2025-06-18 | `server/discover`, 2026-07-28 |
| Decline, then grant public stars and tag management | Read tags selected automatically, private off | Same |
| Summary, filters, catalog, untagged TypeScript search and lookup | Five results reached the client | Same |
| Create, assign, unassign, request rename and deletion | Five results, two pending links | Same |
| Approve both in the browser and call `get_confirmation_status` twice | Two approved results | Same |
| Roll back to read, then off, then restore | Five reads, 404, five reads | Same |
| Sign out in browser and simulate access token expiry | Renewed, read and checked both approvals | Same |
| Revoke in Connected apps | Next call and renewal refused | Same |
| Switch off, undo deletion by keyboard, reconnect with read access | Restored tag visible, new registration | Restored tag visible, reused registration |
| Exhaust a short test budget | Model saw wait, early session lacked tools, recovered after wait | Same |
| Delete account | Access and renewal refused | Same |

The [authorization notes](mcp-authorization.md) include the renewal sequence. Keep raw client output, credentials, OAuth URLs, confirmation links and payloads out of evidence.

### Worker and browser evidence

- Two accounts and multiple grants exercised public and private visibility, the full personal tag catalog, revocation and session changes. Internal, unverified and inactive repositories stayed hidden. The owner alone could inspect private assignments of a deleted tag and restore them after revocation and shutdown.
- With default budgets, 2,300 initially untagged repositories took five previewed batches of 500, 500, 500, 500 and 300. Read-only and off releases blocked both preview applications and continuation calls. A six-minute pause required a fresh preview. Replaying a lost response recovered the same second batch. Five Activity entries covered all 2,300 assignments. Separate tests reject equal-count swaps, stale positions and inaccessible targets. Undo of 100 assignments after 10 later edits reversed 90 and reported 10 conflicts.
- The simulated GitHub recorded no requests during tool use, approvals or recovery. The browser session, manual sync, web tags, export and account deletion still worked with MCP off. Deleting an account while off cleared all five kinds of changes, pending work, receipts and credentials immediately. A later sign-in started empty.
- Agent and private RPC responses carry `no-store` and `noindex`. The retired host returned 410 without redirecting. Worker log checks covered credentials, private names, confirmation IDs and forced database failures. The privacy policy covers personal tags, sync freshness, client copies, temporary plans, retention and deletion.
- At 360 px, keyboard tests covered setup, review, revocation, reading all 100 kept tag names, paging through 51 renamed or assigned repositories and undo during shutdown. Intercepted browser checks covered consent, connection details, confirmation, rollback Activity, undo and privacy with analytics off and with synthetic activation. No analytics requests came from those private flows.

## Before enablement

1. **HTTPS blocker.** Obtain authorization for an isolated development deployment with separate credentials, D1 and AuthStorage. Repeat the [PRD checks](mcp-prd.md) with both clients and synthetic identities over HTTPS, including OAuth callbacks, all tools, renewal, revocation and both rollbacks. Verify edge routing, headers and cron delivery.
2. **Capacity blocker.** Measure deployed CPU against the 10 ms Workers Free limit. Include summary and filters on 5,000 heavily tagged stars, maximum writes, full Activity, confirmation, undo, cleanup and account deletion. Check [D1 reads, writes and storage](mcp-limits.md#write-costs) across owners alongside ordinary web use and sync. Verify the backlog drains under sustained load. Lower limits or increase capacity and repeat if necessary.
3. Only after the relevant checks and operator authorization, follow the [deployment guide](deployment.md). Apply migrations through `0017_protect_recovery` or later before serving this version, including off mode. Preserve the origin, secrets, D1 and AuthStorage. Build with `HOSHINO_MCP_RELEASE=read`, inspect the generated bindings and hourly trigger, then verify discovery, the five-tool listing and owner controls.
4. Enable `write` in a separate build only after all write checks pass. Verify optional permissions start unchecked, the eleven-tool listing, one approved change, Activity and undo. Existing read grants need new consent to write. Monitor [usage and failures](monitoring.md) throughout.

### Upgrading local previews

Main has no deployed agent grants to convert. Apply all migrations in order, even when access is off. For pre-release databases, 0015 rebuilds the two token tables without carrying forward tokens whose grant cannot be proven. Reconnect test clients. Earlier authorization codes cannot redeem. Migration 0016 conservatively requires private access for older receipts and continuations. Earlier previews have the same restriction. Keep the original key and restore access before retrying. Migration 0017 invalidates outstanding confirmation snapshots and installs two assignment triggers. Request new links. History stays available, but older rename impact and undo retention decisions cannot be reconstructed. Preserve these triggers when rebuilding `star_tag` in later migrations.

## Rollback

Rebuild and release the same version with the appropriate setting. Keep migrations, bindings, the cleanup trigger and the owner's web controls intact.

- **Pause writes** with `HOSHINO_MCP_RELEASE=read`. Check that discovery omits `tags:write`, only five read tools remain, direct writes fail, and a previously opened confirmation cannot apply. Verify reads and renewal.
- **Pause all agent access** with `HOSHINO_MCP_RELEASE=off`. Verify discovery, registration, consent, renewal, confirmation and MCP return 404. Check the signed-in library and Connected apps. Setup disappears. The owner can still see paused grants, revoke, inspect Activity and undo for 30 days.
- **Resume** only after resolving the incident. Re-enabling restores unexpired grants without asking again. Revoke individual connections before resuming if they must stay blocked. Review Activity for requests already in flight at switch time.

Expiry continues during a pause or HTTP 429. Respect `Retry-After` and `retryAt`. If a response was lost, retry the identical request and key first to recover a committed result. A five-minute preview that expired before application needs a fresh preview and key. Use the original continuation while valid. A new dry run needs five minutes remaining. Restore any required permissions before retrying, and request a new confirmation if the tag or its assignments changed. After 24 hours from the first commit, review completed batches and select only the remaining work. An unanswered 15-minute confirmation needs a new request and approval. Never silently repeat a declined request.
