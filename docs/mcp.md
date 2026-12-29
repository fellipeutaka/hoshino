# Hoshino MCP tools

This document describes the planned tools for the [remote MCP server](adr/0002-remote-mcp-library-access.md). See the [product requirements](mcp-prd.md) for user stories, acceptance checks and rollout. The endpoint and [authorization](mcp-authorization.md) work behind a disabled flag. The tools are still in design.

## Reading the library

Each connection sees only the active starred repositories covered by its [permissions](adr/0003-agent-authorization.md). Apply these limits before resolving names, counting results or listing filter options. Internal repositories and repositories with unknown visibility are excluded even when private access is enabled.

| Tool | Result |
| --- | --- |
| `get_library_summary` | Repository count, distribution by primary language and visibility, most frequent owners and last sync time. With tag access, include the most used tags and the number of untagged repositories. |
| `search_stars` | A sorted page of repositories matching the agent's search and filter selection. Defaults to `compact`. |
| `get_star` | One repository by GitHub repository ID or exact `owner/repo` name. Defaults to `full`. |
| `list_filters` | Supported filter criteria and available values for the connection, independent of the open browser tab. |
| `list_tags` | The user's complete tag catalog, including unused tags. Requires `tags:read`. |

Search matches names and descriptions. Combine an owner, primary languages, repository attributes and tags using the library's [filtering rules](adr/0001-repository-attribute-filtering.md). Multiple languages match any selected language. Selected tags and the untagged option form a single group in which any match qualifies. Without tag access, omit tag fields and statistics and reject tag-based filters, including untagged.

### Sync information

`get_library_summary` reports the outcome of manual syncs separately from repository counts. A completed sync can return an empty library. A partial sync can leave older repositories active.

| Field | Meaning |
| --- | --- |
| `lastSyncedAt` | When the last complete or partial sync finished. |
| `lastSyncStatus` | `complete`, `partial` or `never`. |
| `lastCompleteSyncAt` | When the last complete sync finished, even if a later one was partial. |

### Search pagination

`search_stars` returns 25 repositories by default and accepts up to 100 per page. Responses include `total`, `hasMore` and `nextCursor`. Use the cursor with the same filters and sort order for the next page. A search cursor is separate from the continuation of a batch change.

### Repository response modes

| Mode | Fields |
| --- | --- |
| `compact` | GitHub repository ID, full name, description, primary language, star count and permitted tags. |
| `full` | All authorized repository metadata from the stored snapshot and current permitted tags. |
| `ids` | GitHub repository IDs only. |

## Managing tags

Writes require `tags:write`. Accept tag IDs or names and repository IDs or full names. Resolve names to stable IDs before writing. If a name is ambiguous, ask for an ID.

| Tool | Effect |
| --- | --- |
| `create_tag` | Create a tag in the user's catalog. |
| `rename_tag` | Request confirmation in Hoshino to rename a tag across the library. |
| `delete_tag` | Request confirmation in Hoshino to delete a tag and all its assignments. |
| `assign_tags` | Add one or more tags to selected repositories. Can create missing tags by explicit request. |
| `unassign_tags` | Remove selected assignments while preserving the tags in the catalog. |
| `get_confirmation_status` | Check the outcome of a pending rename or deletion requested by this connection. |

Assignment changes can target an explicit repository selection or a filter selection. A single [atomic batch](adr/0004-agent-tag-changes.md) can also specify different tags per repository. Missing tags are created only when `assign_tags` receives `createMissingTags: true`. The default is `false`. Assigning `frontend` reuses an existing `Frontend` tag with its spelling intact. An explicit `create_tag` call for the same name returns a conflict with the existing tag ID.

### Large selections and retries

The initial batch limit is 500 repositories. For a larger selection, use the continuation identifier from the previous batch to resume the original set of repository IDs. Each batch commits independently and rechecks access. For example, a selection of 2,300 untagged repositories takes five batches even as applied tags shrink the live search results.

Supply an `idempotencyKey` on writes and reuse it when retrying the same request. Adding an existing assignment or removing an absent assignment leaves it unchanged. A completed batch can report the following result.

```json
{
  "matched": 150,
  "changed": 120,
  "unchanged": 30,
  "createdTags": [],
  "operationId": "op_123"
}
```

### Preview a classification

This example calls `assign_tags` with `dryRun` to preview the changes without creating tags or assignments.

```json
{
  "assignments": [
    { "repository": "facebook/react", "tags": ["Frontend", "UI"] },
    { "repository": "honojs/hono", "tags": ["Backend", "Edge"] },
    { "repository": "drizzle-team/drizzle-orm", "tags": ["Database", "ORM"] }
  ],
  "createMissingTags": true,
  "dryRun": true
}
```
