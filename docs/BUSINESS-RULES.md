# Business Rules

Track progress in the linked GitHub issues.

## Sync

### BR-001: Sync is manual only

- **Issue**: [#3](https://github.com/fellipeutaka/hoshino/issues/3)
- **When**: User's starred repos change on GitHub.
- **Then**: Data in Hoshino stays as-is until the user explicitly clicks "sync". No cron/background job triggers a resync.
- **Rationale**: Keeps infra simple (no queue/cron needed) and gives the user control over when GitHub API calls happen.

## Auth & Session

### BR-002: Session invalidation must be immediate

- **Issue**: [#7](https://github.com/fellipeutaka/hoshino/issues/7)
- **When**: A session is revoked (logout, password change, ban).
- **Then**: The session cache must reflect this on the next request, with no propagation delay.
- **Rationale**: Ruled out Cloudflare KV as the session cache for this reason (eventually consistent, up to 60s propagation lag). Using Upstash Redis instead (strongly consistent within region).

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
