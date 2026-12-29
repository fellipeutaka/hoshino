# Requirements

Track progress in the linked GitHub issues. For a requirement marked `(none yet)`, create an issue and replace the placeholder with its link. FR-006 links directly to its merged pull request.

## Functional Requirements

### Auth

#### FR-001: GitHub OAuth login

- **Issue**: [#1](https://github.com/fellipeutaka/hoshino/issues/1)
- **Description**: User logs in via GitHub OAuth (Better-Auth). Requests scope to read both public and private starred repos.

#### FR-009: Delete a Hoshino account

- **Issue**: [#54](https://github.com/fellipeutaka/hoshino/issues/54)
- **Confirmation**: The user must confirm deletion in the same session that opened the dialog, less than five minutes after signing in. An older session requires a new GitHub sign-in and a separate confirmation.
- **Deletion**: Permanently remove the Hoshino profile, stored GitHub credentials, active and inactive starred repositories, private tags and assignments, agent connections, pending work and change history. Revoke every session, including concurrent sign-ins and delayed session writes. A later GitHub sign-in starts an empty library. GitHub accounts, repositories and stars stay unchanged. Users can revoke Hoshino’s OAuth access in GitHub settings.
- **Retry**: If deletion cannot be confirmed, offer a manual retry. If the session is invalid or the server requires a new sign-in, clear the local session and private cache and prompt the user to sign in again to check the account. If the Worker stops between revocation and deletion, a fresh sign-in is possible after one minute. Report success only after the server confirms deletion.

#### FR-011: Public privacy policy

[Issue #55](https://github.com/fellipeutaka/hoshino/issues/55)

Anyone can read the privacy policy at `/privacy` without signing in. The home header must link to it next to GitHub sign-in and keep the link available in the signed-in library.

#### Agent access and recovery

The [MCP requirements](mcp-prd.md) cover scoped consent, manual sync visibility, tag changes and recovery. During a [rollback](mcp-release.md#rollback), signed-in owners can still revoke connections. They can inspect changed repositories and undo changes for 30 days from each change.

### Star Sync

#### FR-002: Manual sync

- **Issue**: [#3](https://github.com/fellipeutaka/hoshino/issues/3)
- **Description**: User triggers sync via a button in the UI. Fetches all starred repos for the authenticated user from the GitHub API (paginated), including their [explicit visibility](BUSINESS-RULES.md#br-005-visibility-requires-explicit-evidence), and commits the snapshot and its [outcome](BUSINESS-RULES.md#sync-outcome-104) atomically to D1. The library shows the last sync time, including for an empty library, and labels partial syncs. No background/automatic resync.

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
- **Description**: Filter by visibility/type: public, private, internal ([#102](https://github.com/fellipeutaka/hoshino/issues/102)), forks, sources, templates, archived repositories, mirrors, can-be-sponsored — mirroring GitHub's own popover filters, but combinable with owner/org and multi-language filters.

#### FR-007: User categorization (tags/lists)

- **Issue**: [#24](https://github.com/fellipeutaka/hoshino/issues/24)
- **Description**: User can tag/categorize each starred repo (e.g. personal project, already using, want to try later) to replace the manual GitHub Lists workflow.

#### FR-012: Signed-out demo library

[Issue #73](https://github.com/fellipeutaka/hoshino/issues/73)

Visitors can open a labeled demo from the signed-out home page and still reach GitHub sign-in. Show a small, reviewed snapshot of public GitHub repositories, its source and review date, and clearly labeled read-only example tags.

Combine search, owner, multiple primary languages, repository attributes and tags using the library’s filter rules. Unknown attributes match neither Only nor Exclude. Support entering, resetting and leaving the demo by keyboard and on mobile, including when no repositories match.

Keep the filter selection in memory and discard it on exit. The demo never requests GitHub access, runs a sync or reads or writes a personal library. After sign-in, show only the user’s own library with no demo filters applied.

### Library Export

#### FR-008: Personal library download

- **Issue**: [#72](https://github.com/fellipeutaka/hoshino/issues/72)
- **Description**: Signed-in users can download their entire stored library as [JSON](../README.md#export-your-library) without a new sync. The download ignores filters and pagination and preserves repository metadata of any visibility, the stored visibility classification, inactive records, all tags and their assignments. Warn users about private content, exclude credentials and account data, and prevent shared caching.

### App Launch

#### FR-010: Launch Hoshino from the home screen

[Issue #60](https://github.com/fellipeutaka/hoshino/issues/60)

Hoshino must launch in standalone mode at `/` and use the current session. The launch URL must contain no user data.

[Issue #68](https://github.com/fellipeutaka/hoshino/issues/68) covers [mobile installation, browser fallback and validation](mobile.md). Hoshino requires a connection and checks the session on return before showing the library. Sync remains manual.

Under the [offline policy](mobile.md#offline-decision-for-69) ([#69](https://github.com/fellipeutaka/hoshino/issues/69)), all dynamic Worker responses, including pages, authentication responses, OAuth redirects and RPC results, must include the `no-store` directive in `Cache-Control`. Browsers may cache public static assets such as icons and scripts according to their HTTP headers.

## Non-Functional Requirements

#### NFR-001: Session cache

- **Issue**: [#7](https://github.com/fellipeutaka/hoshino/issues/7)
- **Description**: Better Auth uses a SQLite-backed Cloudflare Durable Object for secondary storage. Session lookups must avoid a D1 query on every authenticated request and reject revoked sessions on the next request.

#### NFR-002: Edge deployment

- **Issue**: [#39](https://github.com/fellipeutaka/hoshino/issues/39)
- **Description**: Deploy Hoshino to Cloudflare Workers in @fellipeutaka’s personal Cloudflare account for global low-latency access. Use the Cloudflare CLI (`cf`) with `cloudflare.config.ts` and verify the target account before publishing.

After the [custom domain cutover](custom-domain.md) ([#56](https://github.com/fellipeutaka/hoshino/issues/56)), serve the existing Worker at `https://hoshino.fellipeutaka.com`. Redirect ordinary visits to the old home without forwarding URL parameters, credentials, callbacks or API requests. Returning users sign in again with the same GitHub account and retain their library and tags.

#### NFR-003: GitHub API rate limit handling

- **Issue**: [#38](https://github.com/fellipeutaka/hoshino/issues/38)
- **Description**: Handle GitHub’s authenticated API rate limit (5,000 requests per hour) across paginated syncs of 500+ starred repositories. If pagination stops because of a rate limit, preserve the previous sync snapshot and tag assignments. Tell the user when to retry manually if GitHub provides timing information. If only sponsorship enrichment is limited, report a partial sync.

#### NFR-004: Relational storage

- **Issue**: [#43](https://github.com/fellipeutaka/hoshino/issues/43)
- **Description**: Use one Cloudflare D1 database per environment through Drizzle. Local development and tests use isolated local databases. Preserve account ownership, encrypted credentials, repository identities, sync snapshots and tags during transfer. Verify the target before reopening traffic and retain a rollback path.

#### NFR-005: Public metadata and indexing

[Issue #59](https://github.com/fellipeutaka/hoshino/issues/59)

Keep the home page, privacy policy and social preview crawlable. The home page must explain how to search, tag and combine filters for GitHub stars. Render a distinct title, description and canonical link for each public page on the server. Canonical links, Open Graph metadata and large-image Twitter cards must use the configured public origin, even when visitors use an alias or reload the route. Exclude session data, library details and filter values from metadata.

Disallow API crawling in `robots.txt` and send `X-Robots-Tag: noindex` on authentication, RPC and library export responses for every path spelling the router accepts. Continue to enforce authentication for private data.

#### NFR-006: Public homepage analytics

[Issue #70](https://github.com/fellipeutaka/hoshino/issues/70)

Keep Cloudflare Web Analytics off by default, including in local development and tests. When enabled, measure at most one page load per eligible signed-out visit to the canonical homepage. Exclude OAuth returns, unapproved referrers, user identifiers and library activity. Never render the library in a measured document.

Opening the privacy policy must never delay navigation, count another visit or attribute homepage load timings to `/privacy`. Sign-in and library features must keep working if the script or collector is unavailable. See the [operator guide](web-analytics.md) for eligibility, local checks, activation, dashboard verification and shutdown.
