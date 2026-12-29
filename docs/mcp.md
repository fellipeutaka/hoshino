# Hoshino MCP tools

This document describes the tools for the [remote MCP server](adr/0002-remote-mcp-library-access.md). See the [product requirements](mcp-prd.md) for user stories, acceptance checks and rollout. The endpoint, its [authorization](mcp-authorization.md) and `get_star` work behind a disabled flag. `create_tag` needs a second one for writes. The other tools are still in design.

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

### Look up one repository

`get_star` takes a `repository` and an optional `mode`. The repository is a GitHub ID, as a number or text, or a full `owner/repo` name. Like GitHub, names ignore case.

```json
{ "repository": "honojs/hono", "mode": "compact" }
```

The result is `{ "repository": { ... } }` with the fields of the selected [response mode](#repository-response-modes). It comes from the last manual sync, so a renamed or transferred repository keeps its old name until the user syncs. Its GitHub ID stays the same. In `full`, `syncedAt` tells how old the facts are.

A name can match several repositories when a partial sync keeps an entry whose name another repository has since taken. The agent then receives the matches it can read and has to call again with an ID. Matches outside its permissions are never mentioned or counted.

### Errors

Every tool reports errors as a result with `isError: true` and this JSON as text:

```json
{ "error": { "code": "not_found", "message": "..." } }
```

| Code | Meaning |
| --- | --- |
| `invalid_input` | An argument is missing, malformed or not supported. |
| `not_found` | Nothing this connection can read matches. Hidden, inactive and missing repositories give the same answer. |
| `ambiguous_repository` | Several readable repositories have the name. `candidates` lists them in `compact` mode. |
| `insufficient_permission` | The connection lacks the permission this tool needs. |
| `tag_exists` | The user already has a tag with this name. `tag` has its ID and spelling. |
| `idempotency_key_reused` | The connection already used this key for a different change. |
| `internal_error` | Hoshino failed. The message never includes details of the failure. |

Requests over the [read limits](mcp-limits.md) get HTTP 429 with a `Retry-After` header instead of a tool result.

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

Attributes GitHub did not report are `null`, which means unknown. A `null` primary language means GitHub identified none. Without `tags:read`, repositories have no `tags` field at all. With it, a repository without tags has an empty list.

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

### Create a tag

`create_tag` takes a `name` of 1 to 50 characters after trimming and a required `idempotencyKey` of up to 100.

```json
{
  "name": "Front end",
  "idempotencyKey": "6f1c0c5e-7d0b-4c55-9d5e-3a1f0f0f5a11"
}
```

The result has the new `tag` and an `operationId`, which identifies the change in the user's Activity. A name that differs only in case from an existing tag returns `tag_exists`.

Repeating the request with the same key returns the first result for 30 days, even if the user has since renamed, deleted or undone the tag. The key belongs to one connection and one exact request, including the spelling of the name. A failed request changes nothing and leaves its key free.

The user can [review and undo](adr/0004-agent-tag-changes.md#recovery) the change at `/settings/connections` for 30 days. Agents cannot.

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
