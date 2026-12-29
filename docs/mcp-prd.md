# PRD — Search and organize a Hoshino library through MCP

[Track the PRD and its sub-issues in #103](https://github.com/fellipeutaka/hoshino/issues/103) · First release · Depends on [repository visibility #102](https://github.com/fellipeutaka/hoshino/issues/102)

## Problem Statement

I have hundreds of GitHub stars. When I ask my coding agent which library would suit my project, it cannot search the repositories I already chose or see how I organized them. I have to repeat searches in Hoshino and copy results into the conversation. Sharing my entire library export would also disclose private and inactive records that the agent does not need.

When the agent suggests a useful classification, I still have to apply it repository by repository. I want to delegate that work while controlling what the agent sees, reviewing changes that affect my whole library and recovering from mistakes without losing later edits.

## Solution

Connect an MCP client to Hoshino through a URL and approve its permissions in the browser. Start with public starred repositories. Grant access to private repositories, personal tags or tag management when the task calls for it.

For example, ask the agent to find unarchived TypeScript or Rust projects from a particular owner, group untagged results by purpose and preview the proposed tags. The agent makes the classification decisions. Hoshino searches the sync snapshot, applies authorized changes and shows the results in the same library the user manages on the web.

The user can review and undo agent changes in Hoshino for 30 days. Renaming or deleting a tag requires explicit confirmation in Hoshino because the change can affect repositories the agent cannot see.

## User Stories

### Connect and control access

1. As a signed-in user, I want a copyable MCP URL and setup instructions for Codex, Claude Code and other compatible clients, so that I can connect without installing a local bridge.
2. As a signed-out user following a connection request, I want to resume the same request after signing in, so that I can finish setup without restarting it.
3. As a library owner, I want to see which client is requesting which permissions, so that I can approve only the access I intend to grant or decline the request.
4. As a privacy-conscious user, I want new connections to read only explicitly public starred repositories by default, so that private metadata and personal tags stay hidden.
5. As a library owner, I want to grant private repository access separately, so that I can let one agent work with private projects while keeping another restricted to public projects.
6. As a tag owner, I want to know that reading tags reveals the entire tag catalog, so that I can decide whether even unused tag names are safe to share.
7. As a library owner, I want to grant tag reading without editing, so that an agent can use my organization without changing it.
8. As a library owner, I want the consent screen to explain why managing tags also enables reading them, so that I understand the combined access before approving.
9. As a returning user, I want authorized clients to keep working after I sign out of the browser, so that independent workflows can continue.
10. As a library owner, I want to see each connection's client, permissions, connection date and last use, so that I can identify unfamiliar or abandoned connections.
11. As a library owner, I want revocation to block the next request from that connection, so that I can stop access without disconnecting my other clients.
12. As an occasional user, I want connections to expire after 90 days of inactivity, so that forgotten clients lose access automatically.
13. As a user deleting my account, I want connections, pending actions and agent change history removed with my library, so that an old client cannot reach a new account.

### Explore the library

14. As a developer, I want a summary of my accessible repositories by language, visibility and owner, so that I can understand my library without downloading every page.
15. As a user who granted tag access, I want to see popular tags and an untagged count, so that I can decide what to organize next.
16. As a researcher, I want the latest sync outcome and last complete sync time, so that I can judge the freshness of a recommendation.
17. As a developer, I want the agent to discover available filter values, so that it can use the actual owners, languages and permitted tags in my library.
18. As a developer, I want to combine text search, an owner, several primary languages, repository attributes and tags, so that I can ask the same questions I ask in the app.
19. As a user working in several tabs, I want the agent to supply its own filter selection, so that neither session changes the other's view.
20. As a researcher, I want results sorted by when I starred a project, its popularity or creation date, so that I can prioritize relevant candidates.
21. As a user with a large library, I want cursor pagination and compact or ID-only results, so that my agent can process a collection within its context budget.
22. As a developer, I want to inspect one repository by its full name or GitHub ID, so that I can examine its stored metadata before choosing it.
23. As a library owner, I want counts, filter choices, errors and lookup results to respect the same access rules, so that they cannot reveal hidden repositories.

### Organize and recover

24. As a tag owner, I want the agent to list and create private tags, so that it can reuse my vocabulary and fill gaps.
25. As a tag owner, I want equivalent spellings to resolve to the existing tag, so that capitalization differences do not fragment my catalog.
26. As a developer, I want to add or remove specific tags on a repository, so that I can change its classification while keeping unrelated assignments.
27. As a collector, I want to apply the same tags to a list of repositories or a filter selection, so that I can organize a group in one request.
28. As a collector, I want to assign different tag sets to different repositories in one batch, so that an agent can classify diverse projects efficiently.
29. As a tag owner, I want creation of missing tags to require an explicit option, so that a typo does not silently create a new category.
30. As a library owner, I want an optional batch preview, so that I can check the impact before making a change.
31. As a library owner, I want a stale preview to fail even when the count is unchanged, so that a different set of repositories cannot receive the change.
32. As a collector, I want a large operation to resume from its original selection, so that tagging untagged repositories never skips the next group.
33. As a library owner, I want an invalid target to reject the current batch, so that a partial write cannot leave me guessing which changes succeeded.
34. As a user with an unreliable connection, I want retries to return a consistent outcome, so that a lost response never produces duplicate edits or history.
35. As a tag owner, I want to review the full impact of a rename or deletion in Hoshino, so that I can protect assignments outside the agent's view.
36. As a user following a confirmation link, I want to approve or decline the exact pending request and let the agent check the outcome, so that I stay in control of global changes.
37. As a library owner, I want expired, revoked or changed requests to fail, so that an old link cannot authorize a different operation.
38. As a library owner, I want to see which connection changed which tags and repositories, so that I can investigate unexpected classifications.
39. As a library owner, I want to undo an agent change after disconnecting that agent, so that I can safely recover without granting access again.
40. As a user making later edits, I want undo to preserve those edits and report conflicts, so that recovering from one mistake does not erase subsequent work.
41. As a user processing a large collection, I want a clear retry time when throttled, so that my agent can pause instead of repeatedly failing.

## Implementation Decisions

### Server and authorization

- Serve Streamable HTTP at `https://hoshino.fellipeutaka.com/mcp` on the existing Cloudflare Worker using the official TypeScript MCP server SDK. Handle requests statelessly. Persist grants, pending actions, batch state and history independently of the serving Worker instance.
- Share server-side search, filtering, summary, tag and recovery logic between oRPC and MCP. Web requests authenticate with a browser session. MCP requests authenticate with a resource-bound credential and a live agent connection. Derive the owner and permissions from verified access on every request, including continuations and status checks.
- Use OAuth 2.1 with PKCE, discovery, browser consent and automatic renewal of short-lived access tokens. Keep GitHub credentials server-side. Revocation must block both requests and renewal even while an issued token remains valid. Browser sign-out leaves agent connections intact.
- Prove Better Auth compatibility first. Its OAuth provider requires database-backed sessions alongside secondary storage. Validate D1 and AuthStorage together, including session revocation, account deletion and existing web performance guarantees. Reassess the provider if the proof fails. The provider choice remains provisional.
- Apply the existing origin, privacy and cache protections to the new endpoints. Keep credentials, private metadata and confirmation details out of analytics and operational logs. Exclude sensitive pages and tool responses from indexing.

### Consent and visibility

| Permission | Default | Authority |
| --- | --- | --- |
| `stars:read` | On | Active starred repositories explicitly classified as public |
| `stars:read:private` | Off | Active starred repositories explicitly classified as private |
| `tags:read` | Off | Complete personal tag catalog and assignments on accessible repositories |
| `tags:write` | Off | Tag and assignment changes, with tag reading enabled automatically |

- Use the shared visibility classification from [#102](https://github.com/fellipeutaka/hoshino/issues/102). Exclude internal, unknown, unverified legacy and inactive repositories from all agent repository operations. A new manual sync can establish visibility for legacy records. Disclose that GitHub visibility may have changed since the stored observation.
- Apply access rules before name resolution, filters, counts, pagination, summaries and mutations. Hide tag fields and statistics without tag reading. Reject tag filters, including untagged, without that permission. With permission, even unused and hidden-only tag names are visible. Their protected assignments remain hidden.
- Add a signed-in **Connected apps** page at `/settings/connections` with **Connect an agent**, **Connected apps** and **Activity** sections. Provide setup instructions, connection details, individual revocation, history and user-only undo. Resume the original consent or confirmation after sign-in and validate the active account before acting.

### Tool contract

| Tool | Observable behavior |
| --- | --- |
| `get_library_summary` | Return permitted totals, primary language and visibility distributions, top owners, sync information and, when allowed, top tags and the untagged count. |
| `search_stars` | Search, combine filters, sort and page through the active library. Default to compact results. |
| `get_star` | Inspect one authorized repository by GitHub ID or exact owner and repository name. Default to full results. |
| `list_filters` | Discover criteria and permitted values independently of the browser's filter selection. |
| `list_tags` | List the complete tag catalog with stable IDs and display names. |
| `create_tag` | Create one tag. On a name conflict, return the existing tag ID to the authorized caller. |
| `rename_tag` | Request confirmation to rename a tag across the library. |
| `delete_tag` | Request confirmation to delete a tag and its assignments. |
| `assign_tags` | Add tags to selected repositories, optionally creating missing tags or specifying different tags per repository. |
| `unassign_tags` | Remove selected assignments while preserving the tags and unrelated assignments. |
| `get_confirmation_status` | Return the outcome of this connection's pending request within its permissions. |

- Preserve the app's case-insensitive name and description search, exact owner, primary language and attribute semantics. Match any selected language. Match any selected tag or the untagged option within the tag group. Combine groups with AND. Unknown attributes match neither an active inclusion nor an exclusion. Source is the complement of fork.
- Support visibility, fork, source, template, archived, mirror and sponsorship eligibility. Default to most recently starred. Support ascending and descending star counts and repository creation dates. Keep tie-breaking stable by GitHub repository ID.
- Return 25 results by default and at most 100 per page with `nextCursor`, `hasMore` and `total`. Keep cursors bound to the query and authorized connection. The `compact` mode returns GitHub ID, full name, description, primary language, star count and permitted tags. The `full` mode returns all authorized library metadata. The `ids` mode returns GitHub repository IDs only.
- Persist sync outcomes with the committed sync snapshot, including empty results. Report `lastSyncedAt`, `lastSyncStatus` and `lastCompleteSyncAt`. Distinguish complete, partial and never synced. A partial sync may leave older entries active. A failed attempt preserves the previous committed outcome.

### Changes, previews and retries

- Accept stable IDs or full repository names and tag names. Resolve permitted names to stable IDs before writing. Require an ID for ambiguous names. Preserve the existing trimmed, case-insensitive, per-user tag uniqueness rule and 1–50 character limit. Reuse the existing spelling during assignment.
- Allow creation and assignment changes without per-operation prompts under the write grant. Support an explicit selection, a filter selection or a list of individual repository and tag sets. Only `assign_tags` can create missing tags during assignment, and only with `createMissingTags` explicitly enabled. Include creation in the same atomic batch as the assignments.
- An optional `dryRun` returns the affected count and a preview ID valid for five minutes. It creates no tags, assignments or change history. On execution, recheck authorization and the exact proposed changes. Reject any difference and require a fresh preview.
- Freeze the selected repository IDs before editing. Start with a limit of 500 repositories per batch, subject to load testing. For larger selections return a continuation identifier bound to the original selection and connection. Recheck access on each batch. An invalid or inaccessible target rejects that batch without disclosing protected data. Earlier committed batches remain intact.
- Use an `idempotencyKey` for writes. Replaying the same request must preserve the outcome without repeating edits, pending confirmations or history. Adding an existing assignment and removing an absent assignment count as unchanged. Report matched, changed and unchanged repository counts, created tags and an operation ID.
- For a rename or deletion, return `pending_confirmation` and a Hoshino URL. Show the authenticated owner the full impact, including private and inactive assignments. Apply only after approval. Declining, revocation, changed impact or 15 minutes of elapsed time invalidates the request. The agent receives only the permitted outcome.

### Recovery and operations

Keep agent change history for 30 days from the change, including after connection revocation. Record the connection, time, operation, affected tags and repositories and enough information to undo the actual changes. Detect intervening edits from both the web app and other agents. Report how many changes were reversed and how many were skipped because of conflicts.

| Original change | Result of user-initiated undo in Hoshino |
| --- | --- |
| Create a tag | Remove it only if it remains unchanged and unused. |
| Add or remove assignments | Reverse eligible changes only. Preserve later edits even when a user removed and recreated the same assignment. |
| Rename a tag | Restore the previous name if available and the rename has not been superseded. |
| Delete a tag | Restore the tag and eligible assignments without overwriting a newer tag or merging by name. |

- Account deletion immediately removes connections, authorization data, pending actions, saved selections, sync information and history. A later sign-in starts fresh. Explain in the privacy policy what agents receive, the retention of deleted tag information for recovery, how sign-out differs from revocation and the limits of deleting copies already held by a client.
- Enforce separate read and write limits per user and per connection with additional protection for batches. Return HTTP 429 with retry guidance. Determine final thresholds from Worker CPU, D1 reads, writes and storage measurements under realistic load. The [read limits](mcp-limits.md) record the provisional values and evidence.

## Testing Decisions

Use the built Worker's public HTTP interface as the primary test boundary. Extend the existing custom-domain integration setup with Miniflare, migrated isolated D1, SQLite-backed AuthStorage and synthetic GitHub responses. Exercise the real authorization and MCP flows. Assert what the caller sees and what subsequent requests can observe in the library. Keep tests independent of internal handlers, SQL layout and SDK call order.

| Area | Acceptance evidence |
| --- | --- |
| Authorization and connections | Complete discovery, PKCE, consent, denial and renewal. Verify browser sign-out leaves the grant usable. Reject wrong-account, expired and revoked access on the next request, including renewal. Confirm deletion removes pending work and prevents reuse after sign-in. |
| Visibility and consent | Compare two accounts and multiple connections over public, private, internal, unknown and inactive fixtures. Check direct IDs, names, summaries, errors, filter options, page totals and batch targets. Verify full tag catalog consent never exposes protected links. |
| Search and sync | Compare web and MCP results for equivalent permitted queries. Cover language and tag unions, unknown attributes, ties, cursor boundaries, an empty complete sync, a later partial sync and a failed sync. Verify tool calls never start a sync or fetch GitHub files. |
| Batch integrity | Classify 2,300 initially untagged repositories across five batches at the initial limit. Interrupt and resume after a committed batch. Verify every original target is processed once. Test different tags per repository, a late invalid target, automatic creation rollback and a lost response followed by a retry. |
| Preview and confirmation | Swap one target for another while keeping the count unchanged. Reject the old preview. Exercise both expiry windows, denial, consent under the wrong account, revocation and changed global impact. Verify the agent cannot see hidden impact details. |
| Recovery | Change 100 assignments, edit 10 later, then undo. Expect 90 reversals and 10 reported conflicts. Cover reused names, deleted tags, removed and recreated links, revoked connections, retention expiry and account deletion. |
| Resource limits and privacy | Exercise separate quotas and retry guidance. Check sensitive responses for cache and indexing protections. Verify credentials and personal data stay out of logs and analytics. Measure large reads, writes, history cleanup and undo before enabling writes. |

Use the existing library, tag, OAuth, session and account deletion suites as prior art for fixtures and observable outcomes. Complement HTTP coverage with user-facing tests following the existing session, tag management and deletion dialogs. Cover keyboard operation, consent dependencies, sign-in resumption, impact review, revocation and conflict feedback.

Before launch, verify setup from the URL, consent, permitted tool calls, renewal and revocation with Codex and Claude Code against an isolated development deployment. Use test identities and synthetic library data. Keep production credentials, databases and exports out of testing.

## Out of Scope

- Agent-triggered or scheduled sync, changing GitHub stars, reading repository files or writing to GitHub.
- Agent access to internal repositories, unverified visibility, inactive repository records, full library exports or GitHub credentials.
- Reading the browser's current filter selection, creating saved filters or controlling the browser session.
- Hosting a model, inferring classifications in Hoshino or requiring a particular AI provider.
- Agent approval of global tag changes, agent-initiated undo or indefinite recovery history.
- Implementing repository visibility classification in MCP. The shared Hoshino model belongs to [#102](https://github.com/fellipeutaka/hoshino/issues/102).

## Further Notes

### Delivery sequence

Use feature flags to separate development, read access and write access. Keep public writes disabled until confirmation, history, undo, retention and load checks pass.

| Phase | Deliverable | Completion check |
| --- | --- | --- |
| 1 | Shared visibility classification | Reuse #102. Explicit public and private classifications are available to authorized consumers. |
| 2 | Shared library services and sync metadata | The existing web experience retains its filtering behavior and committed sync outcomes are durable. |
| 3 | OAuth proof of concept and MCP transport | Both target clients connect. Session, renewal, revocation and deletion guarantees hold with the selected provider. |
| 4 | Read tools | Scope checks cover every result, filter choice and aggregate. |
| 5 | Connected apps and consent | Users can complete setup, review access and revoke a connection before read access is released. |
| 6 | Tag tools behind the write flag | Batch previews, retries, continuations and owner confirmations work under concurrent edits. |
| 7 | History, undo and retention | Recovery preserves newer edits. Expiry and account deletion remove retained data. |
| 8 | Compatibility, safety, performance and release | Both client checks, updated privacy disclosures, load measurements and rollback checks pass. |

The implementation plan will use a parent issue and independently testable child issues with explicit dependencies. Reuse #102 as a prerequisite. The OAuth provider and final operating limits remain subject to the evidence described above.
