# Business Rules

Track progress in the linked GitHub issues.

## Sync

### BR-001: Sync is manual only

- **Issue**: [#3](https://github.com/fellipeutaka/hoshino/issues/3)
- **When**: User's starred repos change on GitHub.
- **Then**: Data in Hoshino stays as-is until the user explicitly clicks "sync". No cron/background job triggers a resync.
- **Rationale**: Keeps infra simple (no queue/cron needed) and gives the user control over when GitHub API calls happen.

#### Manual sync cooldown ([#53](https://github.com/fellipeutaka/hoshino/issues/53))

Each authenticated user can start one sync every **60 seconds** by default, across tabs, sessions and Worker instances. To change the interval, export `HOSHINO_SYNC_COOLDOWN_SECONDS` in the shell before starting development or building the Worker. The value must be a whole number from 1 to 86,400 seconds.

The Worker reserves the interval before contacting GitHub. An admitted attempt consumes the interval even if it fails. A separate SQLite-backed `AuthStorage` Durable Object per user stores one deadline. The entry expires at that deadline and an alarm removes it. Rejected attempts never extend the interval, call GitHub or write to the library.

During the cooldown, `stars.sync` returns HTTP 429 with `SYNC_COOLDOWN` and the UTC deadline in `data.retryAt`. GitHub's own limits return `GITHUB_RATE_LIMITED` with GitHub's `data.retryAt` when known. If the local cooldown ends later, the response also includes `data.cooldownUntil`. Without a GitHub deadline, the UI suggests trying again later.

The sync button suggests the later of the two known deadlines, even if a second click hits the local cooldown. It keeps GitHub's deadline in memory for the current user only. This guidance never extends the local cooldown. Users can search, filter and edit tags while waiting. After the deadline they must click sync again.

#### Sync outcome ([#104](https://github.com/fellipeutaka/hoshino/issues/104))

Each complete or partial sync commits its outcome in the same D1 batch as the sync snapshot, even when GitHub returns no stars. `stars.facets` reports the owner's outcome alongside the filter options.

| Field | Meaning |
| --- | --- |
| `lastSyncStatus` | `complete`, `partial` or `never`. |
| `lastSyncedAt` | When the last complete or partial sync committed. `null` for `never`. |
| `lastCompleteSyncAt` | When the last complete sync committed, even if a later one was partial. `null` until one completes. |

A partial sync can leave older repositories active. A failed or throttled attempt changes neither the outcome nor the snapshot. Account deletion removes the outcome.

Libraries synced before Hoshino recorded outcomes report `never` until the next manual sync. Their repository rows cannot show whether that sync was complete, so never infer an outcome from `syncedAt`.

## Auth & Session

### BR-002: Session invalidation must be immediate

- **Issue**: [#7](https://github.com/fellipeutaka/hoshino/issues/7)
- **When**: A session is revoked (logout, password change, ban).
- **Then**: The session cache must reflect this on the next request, with no propagation delay.
- **Rationale**: All reads and revocations for a session go to the same SQLite-backed Cloudflare Durable Object. Its strongly consistent storage ensures the next request sees the revocation.

### BR-003: OAuth tokens never reach the client

- **Issue**: [#37](https://github.com/fellipeutaka/hoshino/issues/37)
- **When**: Hoshino stores, refreshes, or uses GitHub OAuth credentials.
- **Then**: Encrypt access and refresh tokens at rest. Only the server may retrieve and use them. Auth endpoints, RPC responses, cookies, and browser storage must never expose these tokens.
- **Rationale**: GitHub OAuth client secret and user tokens must stay server-side; exposing them client-side is a credential leak risk.

## Filtering

### BR-004: Multi-language filter uses OR logic

- **Issue**: [#21](https://github.com/fellipeutaka/hoshino/issues/21)
- **When**: User selects more than one language filter (e.g. TypeScript + Python).
- **Then**: Results include repos matching ANY of the selected languages, not just the last one selected.
- **Rationale**: This is the exact gap in GitHub's native star filter — selecting a second language currently replaces the first instead of combining.

### BR-005: Visibility requires explicit evidence

- **Issue**: [#102](https://github.com/fellipeutaka/hoshino/issues/102)
- **When**: A manual sync reads a repository, or a user filters by Public, Private or Internal.
- **Then**: Classify visibility only when GitHub's explicit value agrees with its private flag. Otherwise keep the repository in the library with unknown visibility. Unknown visibility matches neither Only nor Exclude. Repositories imported before this rule stay unknown until the user syncs.
- **Rationale**: GitHub sets the same private flag on private and internal repositories, and its absence is not proof of public access. The classification describes the last sync and can change on GitHub at any time. See the [filtering semantics](adr/0001-repository-attribute-filtering.md#repository-visibility).

## Agent changes

### BR-006: Undo never discards later work

- **Issue**: [#114](https://github.com/fellipeutaka/hoshino/issues/114), [#115](https://github.com/fellipeutaka/hoshino/issues/115), [#116](https://github.com/fellipeutaka/hoshino/issues/116), [#120](https://github.com/fellipeutaka/hoshino/issues/120)
- **When**: The user undoes an agent's change in Connected apps.
- **Then**: Reverse it only if nothing was edited since, by the user or another agent. A created tag must be unchanged and unused in the whole library, including private and inactive repositories. A renamed tag must be unedited since and its previous name free. A deleted tag comes back as the same tag if its name is free, on every repository it was on that Hoshino still has. It never merges into another tag with that name or makes an inactive repository active. For added or removed tag assignments, reverse each one that nobody edited since, and report how many were reversed and how many skipped. An assignment someone removed and added again is a later edit, even though it looks the same. Tags created together with assignments follow the rule for created tags after the assignments are reversed, and Activity names the ones that were kept. If nothing can be reversed, change nothing and explain the conflict. History and undo last 30 days from the change, even after the connection is revoked or agent access is switched off. Account deletion removes them immediately.
- **Rationale**: Agents change tags without a prompt for each one, so the user needs a way back that cannot erase their own edits. See the [recovery decision](adr/0004-agent-tag-changes.md).

### BR-007: Only the owner changes a whole tag

- **Issue**: [#119](https://github.com/fellipeutaka/hoshino/issues/119), [#120](https://github.com/fellipeutaka/hoshino/issues/120)
- **When**: An agent asks to rename or delete a tag.
- **Then**: Change nothing until the owner approves that exact request in Hoshino within 15 minutes. Show them every affected repository, including private and inactive ones. Reject the approval if the connection was revoked or lost `tags:write`, writes are off, the tag was deleted, the tag or its set of repositories changed, or another tag has the new name. Changing the tag or its assignments permanently invalidates the request, even if the change is later reversed. Only the owner sees which repositories a rename affected in Activity. Tell the agent only whether the request is pending, approved, declined or expired.
- **Rationale**: The change reaches repositories the agent cannot see, so it can neither judge the impact nor be told about it. See [how confirmation works](adr/0004-agent-tag-changes.md#how-confirmation-works).

### BR-008: A batch preview fixes the exact change

[Issue #117](https://github.com/fellipeutaka/hoshino/issues/117) covers optional previews for adding and removing tags. Only the same connection can apply a preview, once, with the same tool and within five minutes. Check current access, repository identities, tag revisions, proposed new tags and the exact assignments again when committing. If the impact changed, reject the entire batch and require a new preview. The error must leave hidden repositories private.

A count alone cannot identify a change. A manual sync or another edit can exchange one eligible repository for another. See [how previews work](adr/0004-agent-tag-changes.md#how-previews-work).

### BR-009: A continuation keeps the original selection

[Issue #118](https://github.com/fellipeutaka/hoshino/issues/118) covers changes that span several batches. Only the original connection and tool can resume a selection, for 24 hours. Each batch must still have access to every target it changes. If any target is unavailable, reject the whole batch without identifying it or advancing progress. Never add, replace or skip repositories. Retrying with the same key returns the same result only with the required access. Private matches anywhere in the selection protect progress and retry counts even after completion. A new preview requires five minutes left on the continuation. Earlier batches stay committed and can be undone individually.

### BR-010: Agent limits preserve privacy and batch progress

[Issue #121](https://github.com/fellipeutaka/hoshino/issues/121) separates [read and write allowances](mcp-limits.md) for each connection and its owner. Reserve every applicable allowance together. An HTTP 429 gives a retry time and leaves usage, pending actions, previews, history and progress unchanged. Never vary the charge with hidden library size or the impact of an owner confirmation. The owner can still review and undo changes.
