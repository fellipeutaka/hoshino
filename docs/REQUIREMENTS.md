# Requirements

Status lives in GitHub Issues (this repo). `**Issue**:` links to the tracker item. When `(none yet)`, the agent creates the issue and writes back the ID (e.g. `#12`).

## Functional Requirements

### Auth

#### FR-001: GitHub OAuth login

- **Issue**: (none yet)
- **Description**: User logs in via GitHub OAuth (Better-Auth). Requests scope to read both public and private starred repos.

### Star Sync

#### FR-002: Manual sync

- **Issue**: (none yet)
- **Description**: User triggers sync via a button in the UI. Fetches all starred repos for the authenticated user from the GitHub API (paginated), upserts into Postgres. No background/automatic resync.

### Search & Filter

#### FR-003: Full-text search

- **Issue**: (none yet)
- **Description**: Search starred repos by name and description.

#### FR-004: Owner/organization filter

- **Issue**: (none yet)
- **Description**: Filter starred repos by repo owner or organization (not supported by native GitHub star UI).

#### FR-005: Multi-language filter

- **Issue**: (none yet)
- **Description**: Filter by primary language, selecting multiple languages at once (e.g. TypeScript + Python), combined with OR logic. Native GitHub UI only allows one language at a time.

#### FR-006: Repo attribute filters

- **Issue**: (none yet)
- **Description**: Filter by visibility/type: public, private, forks, sources, templates, mirrors, can-be-sponsored — mirroring GitHub's own popover filters, but combinable with owner/org and multi-language filters.

#### FR-007: User categorization (tags/lists)

- **Issue**: (none yet)
- **Description**: User can tag/categorize each starred repo (e.g. personal project, already using, want to try later) to replace the manual GitHub Lists workflow.

## Non-Functional Requirements

#### NFR-001: Session cache

- **Issue**: (none yet)
- **Description**: Auth session lookups go through a cache layer (Upstash Redis) instead of hitting Postgres on every authenticated request. Cache must be strongly consistent so session revocation (logout, etc.) takes effect immediately.

#### NFR-002: Edge deployment

- **Issue**: (none yet)
- **Description**: App deployed on Cloudflare Workers for global low-latency access.

#### NFR-003: GitHub API rate limit handling

- **Issue**: (none yet)
- **Description**: Sync must handle GitHub's authenticated rate limit (5000 req/hr) gracefully across pagination of large star lists (500+ repos per user).
