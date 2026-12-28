# Requirements

Track progress in the linked GitHub issues. For a requirement marked `(none yet)`, create an issue and replace the placeholder with its link. FR-006 links directly to its merged pull request.

## Functional Requirements

### Auth

#### FR-001: GitHub OAuth login

- **Issue**: [#1](https://github.com/fellipeutaka/hoshino/issues/1)
- **Description**: User logs in via GitHub OAuth (Better-Auth). Requests scope to read both public and private starred repos.

### Star Sync

#### FR-002: Manual sync

- **Issue**: [#3](https://github.com/fellipeutaka/hoshino/issues/3)
- **Description**: User triggers sync via a button in the UI. Fetches all starred repos for the authenticated user from the GitHub API (paginated), commits the snapshot atomically to D1. No background/automatic resync.

### Search & Filter

#### FR-003: Full-text search

- **Issue**: [#5](https://github.com/fellipeutaka/hoshino/issues/5)
- **Description**: Search starred repos by name and description.

#### FR-004: Owner/organization filter

- **Issue**: [#6](https://github.com/fellipeutaka/hoshino/issues/6)
- **Description**: Filter starred repos by repo owner or organization (not supported by native GitHub star UI).

#### FR-005: Multi-language filter

- **Issue**: [#21](https://github.com/fellipeutaka/hoshino/issues/21)
- **Description**: Filter by primary language, selecting multiple languages at once (e.g. TypeScript + Python), combined with OR logic. Native GitHub UI only allows one language at a time.

#### FR-006: Repo attribute filters

- **Implementation**: [PR #23](https://github.com/fellipeutaka/hoshino/pull/23)
- **Description**: Filter by visibility/type: public, private, forks, sources, templates, archived repositories, mirrors, can-be-sponsored — mirroring GitHub's own popover filters, but combinable with owner/org and multi-language filters.

#### FR-007: User categorization (tags/lists)

- **Issue**: [#24](https://github.com/fellipeutaka/hoshino/issues/24)
- **Description**: User can tag/categorize each starred repo (e.g. personal project, already using, want to try later) to replace the manual GitHub Lists workflow.

### Library Export

#### FR-008: Personal library download

- **Issue**: [#72](https://github.com/fellipeutaka/hoshino/issues/72)
- **Description**: Signed-in users can download their entire stored library as [JSON](../README.md#export-your-library) without a new sync. The download ignores filters and pagination and preserves public and private repository metadata, inactive records, all tags and their assignments. Warn users about private content, exclude credentials and account data, and prevent shared caching.

## Non-Functional Requirements

#### NFR-001: Session cache

- **Issue**: [#7](https://github.com/fellipeutaka/hoshino/issues/7)
- **Description**: Better Auth uses a SQLite-backed Cloudflare Durable Object for secondary storage. Session lookups must avoid a D1 query on every authenticated request and reject revoked sessions on the next request.

#### NFR-002: Edge deployment

- **Issue**: [#39](https://github.com/fellipeutaka/hoshino/issues/39)
- **Description**: Deploy Hoshino to Cloudflare Workers in @fellipeutaka’s personal Cloudflare account for global low-latency access. Use the Cloudflare CLI (`cf`) with `cloudflare.config.ts` and verify the target account before publishing.

#### NFR-003: GitHub API rate limit handling

- **Issue**: [#38](https://github.com/fellipeutaka/hoshino/issues/38)
- **Description**: Handle GitHub’s authenticated API rate limit (5,000 requests per hour) across paginated syncs of 500+ starred repositories. If pagination stops because of a rate limit, preserve the previous sync snapshot and tag assignments. Tell the user when to retry manually if GitHub provides timing information. If only sponsorship enrichment is limited, report a partial sync.

#### NFR-004: Relational storage

- **Issue**: [#43](https://github.com/fellipeutaka/hoshino/issues/43)
- **Description**: Use one Cloudflare D1 database per environment through Drizzle. Local development and tests use isolated local databases. Preserve account ownership, encrypted credentials, repository identities, sync snapshots and tags during transfer. Verify the target before reopening traffic and retain a rollback path.
