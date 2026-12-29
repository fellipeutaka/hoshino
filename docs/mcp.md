# Hoshino MCP tools

This document describes the tools for the [remote MCP server](adr/0002-remote-mcp-library-access.md). See the [product requirements](mcp-prd.md) for user stories, acceptance checks and rollout. The endpoint, its [authorization](mcp-authorization.md), `get_library_summary`, `get_star`, `list_filters`, `list_tags` and `search_stars` are available in the [read and write releases](mcp-release.md), both off by default. `create_tag`, `assign_tags`, `unassign_tags`, `rename_tag`, `delete_tag` and `get_confirmation_status` require the write release and a `tags:write` grant.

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

### Summarize the library

`get_library_summary` takes no arguments and covers every repository the connection can read, not one page of them.

```json
{
  "total": 5,
  "visibility": { "public": 3, "private": 2 },
  "languages": [
    { "language": "TypeScript", "count": 3 },
    { "language": null, "count": 2 }
  ],
  "topOwners": [{ "ownerLogin": "honojs", "count": 5 }],
  "topTags": [{ "id": "...", "name": "Backend", "count": 4 }],
  "untagged": 1,
  "lastSyncStatus": "partial",
  "lastSyncedAt": "2026-12-29T18:00:00.000Z",
  "lastCompleteSyncAt": "2026-12-20T09:30:00.000Z"
}
```

- **Lists start with the most frequent entry.** Names break ties. `languages` is complete, and its `null` entry counts repositories without a primary language. `topOwners` and `topTags` have at most 10 entries.
- **`private` is absent without `stars:read:private`**, because a zero would suggest that the library has none.
- **`topTags` and `untagged` are absent without `tags:read`.** They count only repositories this connection can read. A tag with only hidden assignments is left out, like an unused one.
- **All numbers and sync fields come from the same moment**, even while a sync is running. See [sync information](#sync-information) for what those fields mean.

### Look up one repository

`get_star` takes a `repository` and an optional `mode`. The repository is a GitHub ID, as a number or text, or a full `owner/repo` name. Like GitHub, names ignore case.

```json
{ "repository": "honojs/hono", "mode": "compact" }
```

The result is `{ "repository": { ... } }` with the fields of the selected [response mode](#repository-response-modes). It comes from the last manual sync, so a renamed or transferred repository keeps its old name until the user syncs. Its GitHub ID stays the same. In `full`, `syncedAt` tells how old the facts are.

A name can match several repositories when a partial sync keeps an entry whose name another repository has since taken. The agent then receives the matches it can read and has to call again with an ID. Matches outside its permissions are never mentioned or counted.

### Search and filter

Every argument of `search_stars` is optional.

```json
{
  "filters": {
    "search": "router",
    "languages": ["TypeScript", "Rust"],
    "isArchived": false
  },
  "sort": "stars-desc",
  "limit": 50
}
```

| Filter | Matches |
| --- | --- |
| `search` | Text in the name or description, ignoring case. |
| `ownerLogin` | The exact owner or organization. |
| `languages` | Any of these primary languages. |
| `tags` | Any of these tags, by ID or name. |
| `untagged` | Repositories without tags. Accepts only `true`. |
| `visibility` | `public` or `private`. |
| `isFork`, `isSource`, `isTemplate`, `isArchived`, `isMirror`, `isSponsorable` | `true` requires the attribute and `false` excludes it. Unknown values match neither. |

`sort` is `starred` (most recent first, the default), `stars-desc`, `stars-asc`, `created-desc` or `created-asc`. Repositories without a known creation date come last in both directions. The GitHub repository ID breaks ties in the direction of the sort.

`list_filters` takes no arguments. It returns the `ownerLogin`, `languages` and `visibility` values found in the repositories this connection can read, and the names of the `attributes` that take `true` or `false`. With `tags:read` it also returns `tags`, the complete tag catalog. Selecting an owner, name or language that is hidden gives the same empty page as one that does not exist.

Asking for `private` without `stars:read:private` is refused with `permission_required`, because an empty page would suggest that the library has none.

### Tags

`list_tags` takes no arguments and returns `{ "tags": [{ "id": "...", "name": "..." }] }`. The catalog includes unused tags and tags assigned only to repositories this connection cannot read. Neither tool says how often a tag is used or that some of its assignments are hidden. Filtering by a tag with only hidden assignments gives the same empty page as an unused one.

```json
{
  "filters": {
    "tags": ["Frontend", "UI"],
    "untagged": true,
    "languages": ["TypeScript"]
  }
}
```

`tags` and `untagged` form one group. This example matches TypeScript repositories that have either tag or no tags at all.

- **Names ignore case and surrounding spaces**, like the catalog itself. A UUID always refers to an ID, even after deletion. If a tag has a UUID for a name, use its own ID from `list_tags`.
- **A tag that does not resolve fails the whole search** with `tag_not_found`. `unknownTags` repeats the references that match nothing in the user's catalog. Another user's tags count as missing.
- **An empty `tags` list and `untagged: false` are refused** with `invalid_input`, because an agent could mean something else by them than no filter.
- **Without `tags:read`**, `list_tags`, `tags` and `untagged` are refused with `permission_required` before anything is looked up. The answer is the same whether a tag exists or not.

### Errors

Every tool reports errors as a result with `isError: true` and this JSON as text:

```json
{ "error": { "code": "not_found", "message": "..." } }
```

| Code | Meaning |
| --- | --- |
| `invalid_cursor` | The cursor does not continue this search. Search again without one. See [what a cursor promises](#search-pagination). |
| `invalid_input` | An argument is missing, malformed or not supported. |
| `not_found` | Nothing this connection can read matches. Hidden, inactive and missing repositories give the same answer. `assign_tags` and `unassign_tags` repeat the references that match nothing in `unknownRepositories`. |
| `ambiguous_repository` | Several readable repositories have the name. `candidates` lists them in `compact` mode. |
| `permission_required` | The request needs a permission the user has not granted to this connection. |
| `tag_not_found` | Tags in the request match nothing in the user's catalog. `unknownTags` lists them. Requires `tags:read`. |
| `invalid_continuation` | No live continuation for this connection and tool. |
| `unavailable_repositories` | The next batch needs a repository the connection cannot access. The batch stays pending. |
| `preview_not_found` | No unused, unexpired preview for this connection and tool. |
| `preview_outdated` | The proposed change or batch position changed. Make a new preview. |
| `tag_exists` | The user already has a tag with this name, or another tag has the new name. `tag` has its ID and spelling. |
| `idempotency_key_reused` | The connection already used this key for a different change. |
| `internal_error` | Hoshino failed. The message never includes details of the failure. |

Requests over the [read or write limits](mcp-limits.md) get HTTP 429 with `Retry-After` in seconds and `retryAt` in UTC. Pause and retry the same request with the same key. Refusal leaves changes, previews and progress untouched. Reads and writes have separate allowances. Waiting never extends the life of a preview or a continuation. A write that cannot fit even in a fresh window gets HTTP 413. Reduce its size before retrying.

### Sync information

`get_library_summary` reports the outcome of manual syncs separately from repository counts. A completed sync can return an empty library. A partial sync can leave older repositories active.

| Field | Meaning |
| --- | --- |
| `lastSyncedAt` | When the last complete or partial sync finished. |
| `lastSyncStatus` | `complete`, `partial` or `never`. |
| `lastCompleteSyncAt` | When the last complete sync finished, even if a later one was partial. |

Both times are `null` for `never`, and `lastCompleteSyncAt` is `null` until a sync completes. A failed or throttled attempt changes none of the fields.

A `total` of 0 does not mean that the user never synced. After a sync, it means that the library has no repository this connection can read. The summary never says whether others exist. The reverse also happens: a library last synced before Hoshino recorded outcomes has repositories and still reports `never` until its next sync.

### Search pagination

`search_stars` returns `repositories`, `total`, `hasMore` and `nextCursor`. A page has 25 repositories by default and at most 100. `total` counts every match, not only the rest. It is counted on the first page and stays the same while the cursor works. `nextCursor` is `null` on the last page.

For the next page, repeat the same `filters` and `sort` with `cursor`. `limit` and `mode` can change between pages. A search cursor is separate from the continuation of a batch change.

A cursor continues one search over one [sync snapshot](../CONTEXT.md). Following cursors to the end returns every match exactly once, including ties. A cursor stops working with `invalid_cursor`, and the agent has to start again, when any of these differ from the page that returned it:

- the connection, its filters or its sort,
- whether it can read private repositories,
- the sync snapshot, because a sync can move repositories to a page the agent has already read,
- with `tags` or `untagged`, the set of repositories that match all filters.

Renewing a token keeps a cursor valid. Without a tag filter, so does changing tags or tag permissions. Tags in each page reflect the time of that page. Cursors have no time limit of their own.

#### Tags that change between pages

A search by tag never skips a repository or reports an outdated `total` because of a tag edit. If an edit in the web app or by any agent makes a repository start or stop matching, the next page fails with `invalid_cursor`. Edits that leave the matches as they were keep the cursor valid:

- renaming a tag that the agent selected by ID,
- adding another tag to a repository that already matches,
- any change to a repository that another filter excludes or that this connection cannot read. The cursor therefore never reveals such a change.

A selected tag that was deleted, or renamed when the agent selected it by name, gives `tag_not_found`.

**Tagging untagged repositories ends the search that found them.** Search again without a cursor after each change: the tagged repositories no longer match, so the first page has the next ones. Alternatively, read every page before the first change. For more than a page or two, prefer [`assign_tags` with a filter selection](#change-many-repositories). It fixes the repositories before it writes, so its own changes cannot affect them.

#### What a cursor grants

A cursor grants nothing. Every page applies the current permissions, so a copied or edited cursor cannot reach a repository the connection cannot read. Treat it as opaque, because its format can change.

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

### Rename a tag

A rename changes the tag on every repository, including those the agent cannot see. `rename_tag` therefore changes nothing. It asks the user, who answers in Hoshino.

```json
{
  "tag": "frontend",
  "name": "Front end",
  "idempotencyKey": "0d7c5a1e-52a3-4a0e-9a53-6c1f6f0a7b22"
}
```

`tag` is an ID or a name. The result has the link to give to the user:

```json
{
  "status": "pending_confirmation",
  "confirmationId": "3b0f...",
  "url": "https://<Hoshino>/settings/confirmations/3b0f...",
  "expiresAt": "2026-12-29T17:20:00.000Z"
}
```

Repeating the request with the same key returns the same link, even after the user answered. Check the current state with `get_confirmation_status`. A new name that belongs to another tag returns `tag_exists`. Changing only the capitalization is a rename too.

`get_confirmation_status` takes a `confirmationId`. Only the connection that made the request can ask. It answers for 30 days.

| `status` | Meaning |
| --- | --- |
| `pending_confirmation` | The user can answer until `expiresAt`. |
| `approved` | The change is done. `operationId` identifies it in the user's Activity. |
| `declined` | The user said no. Nothing changed. |
| `expired` | 15 minutes passed without an approval. Nothing changed. |

**A pending request can be impossible to approve.** The tag, its repositories or the names in the catalog may have changed since the agent asked, or the user deleted the tag. Only the user learns this. A change to the tag or its assignments permanently invalidates the request even if undone. The owner can free a conflicting name within the original window. The agent keeps reading `pending_confirmation` until the request expires, because any other answer would reveal a change it may not be allowed to see. If a request expires, ask the user before making a new one.

### Delete a tag

`delete_tag` works like [`rename_tag`](#rename-a-tag), because a deletion also reaches repositories the agent cannot see. It takes a `tag` and an `idempotencyKey`, changes nothing and returns the same kind of link. Check the answer with `get_confirmation_status`.

```json
{
  "tag": "frontend",
  "idempotencyKey": "5b0f4c57-0c0e-4f3a-8f0c-6a3b1f0e9d11"
}
```

The user sees every repository with the tag. Approving deletes the tag and removes it from all of them at once. The agent learns that the deletion happened, not how many repositories it affected.

For 30 days the user can restore the tag in Activity, with its ID and its repositories. If another tag has the name by then, the user has to rename or delete that one first.

### Add and remove tags

`assign_tags` adds tags to repositories and `unassign_tags` removes them. Both select repositories in the same ways and leave every other tag of a repository as it is.

```json
{
  "assignments": [{ "repository": "honojs/hono", "tags": ["Backend", "edge"] }],
  "idempotencyKey": "0b8f6f0e-6a55-4a0c-8f7e-0f3f3c1b2a9d"
}
```

Each entry of `assignments` has 1 to 20 `tags`. The repository is a GitHub ID or full name, as in `get_star`. Tags are IDs or [names](#tags). Both tools accept an optional [preview](#preview-a-classification).

```json
{
  "matched": 1,
  "changed": 1,
  "unchanged": 0,
  "createdTags": [],
  "operationId": "..."
}
```

The counts are repositories. One with some new and some existing tags counts as changed, and only the new ones become part of the change. If nothing changed, `operationId` is `null` and Activity has no entry. For a batch, the owner can open **Show repositories** in Activity to see which tags changed on each repository. Repository names follow the latest sync. Tag names are the ones recorded at the time of the change.

- **All or nothing:** if one tag or repository does not resolve, nothing changes and no tag is created. Repositories are checked first, so the answer for one the connection cannot read is always the same `not_found`, whichever tags exist.
- **Checked again on commit:** if a repository was hidden, a tag deleted or a permission withdrawn in the meantime, nothing is written. For direct writes, Hoshino can resolve the tags again after a concurrent edit. The selected repositories stay fixed.
- **Retries** follow the same rules as [`create_tag`](#create-a-tag). A retry returns the first result even if the names no longer resolve, and it does not repeat a change the user has edited or undone since.

### Change many repositories

One call can request **500 repositories, 1,000 tag assignments and 100 distinct tags**. A write request can be at most 128 KiB including the JSON-RPC envelope. With 500 repositories, two shared tags fit. For 20 shared tags use up to 50 repositories. Explicit lists count every requested pair before deduplication. For filters Hoshino checks the resolved batch and returns `invalid_input` when too many pairs or distinct tags would be involved. Narrow the selection or use fewer tags.

Send exactly one selection from this table.

| Selection | Tags |
| --- | --- |
| `assignments` | Each repository has its own `tags`. |
| `repositories`, a list of IDs or full names | The same `tags` for all. |
| `filters`, as in [`search_stars`](#search-and-filter) | The same `tags` for every match. |
| `continuation` from [a previous batch](#large-selections-and-retries) | Uses the original tags. Omit `tags` and `createMissingTags`. |

```json
{
  "filters": { "untagged": true, "languages": ["Rust"] },
  "tags": ["Systems", "Triage"],
  "createMissingTags": true,
  "idempotencyKey": "7a1d6f0c-92b1-4b57-8f55-7a3f5d1b9c10"
}
```

- **Matches are fixed before anything changes.** Tagging untagged repositories does not shrink the selection halfway. A retry with the same key returns the first result and does not select again.
- **A repository named twice counts once** and gets the tags of all its entries.
- **At least one filter is required, and none may be blank.** `{}`, an empty `search` or an empty `languages` is inactive in a search. In a write it would silently widen the change, up to the whole library, so it is refused with `invalid_input`. To mean everything, say so with `"visibility": "public"`, and `"private"` in a second call.
- **More than 500 matches** start a series of batches. Explicit lists still have a limit of 500 entries.
- **No match is a success** with `matched: 0`. It creates no tags.

#### Create missing tags

With `createMissingTags: true`, `assign_tags` creates the tags whose names do not exist, in the same atomic change. `createdTags` lists them. `UI` and `ui` create one tag, spelled as it first appears. Undoing the change also deletes the created tags that nobody has edited or used since.

- A reference in the form of a tag ID never becomes a name. If it matches nothing, the request fails with `tag_not_found`.
- A name over 50 characters or more than 100 new tags in one call is `invalid_input`.
- `unassign_tags` does not take this argument.

### Large selections and retries

For a filter with 2,300 matches, the first call processes 500 repositories and saves the original selection. The next four calls process 500, 500, 500 and 300, even when tagging previously untagged repositories changes the live results. Later matches never join.

Each result counts just that batch. Only a selection larger than 500 also reports cumulative `progress`. For example, the first result might be

```json
{
  "matched": 500,
  "changed": 470,
  "unchanged": 30,
  "createdTags": [],
  "operationId": "op_123",
  "progress": {
    "total": 2300,
    "completed": 500,
    "remaining": 1800,
    "continuation": "d5a75838-ddf8-489a-9938-c12686fe726b",
    "expiresAt": "2026-12-30T12:00:00.000Z"
  }
}
```

Use the same connection and tool for the next batch. Send only the continuation and a **new** key for each new batch.

```json
{
  "continuation": "d5a75838-ddf8-489a-9938-c12686fe726b",
  "idempotencyKey": "565ffd79-e459-45dd-8eea-01819bfe0bcd"
}
```

- **After an interruption**, retry the exact request with the same key to recover its result, including the continuation. A new key asks to process the next batch. Stop when `progress.continuation` is `null`. Each changed batch has a separate Activity entry and undo. Undo does not rewind progress.
- **If a repository becomes unavailable**, the entire current batch fails with `unavailable_repositories`. Earlier batches stand. Retry when access returns. Hoshino never skips or replaces a target. Renaming a tag keeps its identity. Deleting one stops the operation with `tag_not_found`, even if another tag takes its name.
- **A continuation lasts 24 hours** from the first batch. Expiry, a different connection or tool, and using a search cursor all give `invalid_continuation`. Revoking access or deleting the account erases the saved selection. To start over after expiry, review the current filters and use a new key.

### Preview a classification

For either `assign_tags` or `unassign_tags`, add `"dryRun": true` to any batch. The same permissions and limits apply. A dry run needs no idempotency key and creates no tags, assignments or Activity entries. You can still write directly without a preview.

A dry run previews **one batch**. For a large filter, applying its first preview checks the entire original selection and returns the first continuation. For each later batch, send `{"continuation": "...", "dryRun": true}` to preview the next targets without advancing. Apply with just `previewId` and a new `idempotencyKey`. If another call advances first, the preview expires or the impact changes, review a fresh preview. A retry with the same key recovers the original progress when the connection still has the required access. Private matches anywhere in the selection protect the total even after completion. Losing private access withholds those results, including unchanged counts, without making the key reusable. Restore access before retrying. In the last five minutes of the 24-hour window a new preview returns `invalid_continuation`. Direct writes remain available until expiry.

For example, preview these assignments with `assign_tags`.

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

Suppose the first repository already has both tags, the other two need changes and only `Edge` would be new. The response gives the counts in repositories and lists proposed tag names under `preview.newTags`.

```json
{
  "matched": 3,
  "changed": 2,
  "unchanged": 1,
  "createdTags": [],
  "operationId": null,
  "preview": {
    "id": "c328990b-da9c-482e-a972-dfd492267518",
    "expiresAt": "2026-12-29T12:05:00.000Z",
    "newTags": ["Edge"]
  }
}
```

To apply it, call the same tool through the same connection within five minutes. Send just the preview ID and a fresh key.

```json
{
  "previewId": "c328990b-da9c-482e-a972-dfd492267518",
  "idempotencyKey": "47e4520d-1c11-4dcb-b5ef-b1dda279ac62"
}
```

- If the response was lost, retry with that same key. With the required permissions, an accepted change returns its original result even after the preview expires.
- `preview_outdated` means the preview could no longer be trusted. For example, a sync can swap two matches of a filter, or someone can create a proposed tag. Hoshino discards the preview and changes nothing, even if the counts stayed the same. Run a new dry run and review its impact.
- `preview_not_found` covers expired, used, missing and mismatched previews. A preview belongs to one connection and one tool. Revoking the connection or deleting the account removes its previews.
