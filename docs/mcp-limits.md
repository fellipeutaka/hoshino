# MCP request limits

Hoshino limits reads and writes independently for each agent connection and for its owner across all connections. [#112](https://github.com/fellipeutaka/hoshino/issues/112) and [#113](https://github.com/fellipeutaka/hoshino/issues/113) cover reads. [#121](https://github.com/fellipeutaka/hoshino/issues/121) adds batch and write budgets and removes the dependence on hidden library size.

## Read limits

| Budget | Requests per minute | Requests per day | Estimated rows per day |
| --- | --- | --- | --- |
| One connection | 60 | 500 | 500,000 |
| All connections of one user, together | 120 | 1,000 | 1,000,000 |

- **What counts:** every authenticated request except the [write calls](#write-limits), including the ones clients send to start a session. Codex sends three before its first tool call and Claude Code sends two. Requests without a valid token are refused earlier and count for nobody.
- **Windows** for either kind of budget start at the first use of that unit and reset completely when they end. The daily window is 24 hours from that request, not a calendar day.
- **Requests refused with 429 do not count.** Retrying early never extends the wait.
- **JSON-RPC arrays are refused** with HTTP 400. Older protocol revisions allow up to 100 calls in one request, which would count as one.
- **The web app and manual sync** use none of these budgets.

To change the limits, export `HOSHINO_MCP_READ_LIMITS` before starting development or building. This replaces both lists. Keep both units in each list to retain both protections. Each unit and time window can appear only once per list. Requests and rows may share a window. Windows can last up to 86,400 seconds. An invalid value fails the build.

```sh
export HOSHINO_MCP_READ_LIMITS='{
  "connection": [{ "requests": 60, "seconds": 60 }, { "requests": 500, "seconds": 86400 }, { "rows": 500000, "seconds": 86400 }],
  "user": [{ "requests": 120, "seconds": 60 }, { "requests": 1000, "seconds": 86400 }, { "rows": 1000000, "seconds": 86400 }]
}'
```

## Write limits

**Keep production writes off.** These defaults bound one client's loop on the measured workload. The database and Worker allowances are shared across accounts. See [write costs](#write-costs) and the [release checks](mcp-release.md).

| Unit            | Window     | One connection | All connections of one user |
| --------------- | ---------- | -------------: | --------------------------: |
| `requests`      | 1 minute   |             60 |                          90 |
| `requests`      | 24 hours   |            120 |                         180 |
| `bytes`         | 1 minute   |        524,288 |                     786,432 |
| `repositories`  | 24 hours   |         10,000 |                      15,000 |
| `links`         | 24 hours   |          8,000 |                      10,000 |
| `newTags`       | 24 hours   |            800 |                       1,000 |
| `previews`      | 5 minutes  |             10 |                          15 |
| `previewLinks`  | 24 hours   |          8,000 |                      10,000 |
| `confirmations` | 15 minutes |             10 |                          15 |
| `confirmations` | 24 hours   |             12 |                          20 |

The Worker charges authorized calls to `create_tag`, `assign_tags`, `unassign_tags`, `rename_tag` and `delete_tag` against the write budgets. Each admitted request costs one request and the UTF-8 bytes of the entire JSON body. Failures, no-ops and idempotent retries still cost work. Session setup, reads, calls without write permission and `get_confirmation_status` use only the read budgets. The owner's web requests, including confirmation and undo, use neither.

- **A batch** can request 500 repositories, 1,000 assignments and 100 distinct tags, including existing tags. Each entry still takes up to 20 tag references. The Worker counts explicit entries as sent. For shared tags multiply the repository count by the number of tags. For individual sets add their lengths.
- **Filters** reserve 500 repositories and up to 1,000 assignments, even for a sparse result. After resolving the selection and equivalent names, a batch above 1,000 assignments fails with `invalid_input`. No saved position advances. A continuation or application of a preview reserves 500 repositories and 1,000 assignments even on the last page. No quota decision looks up saved state, counts matches or reveals hidden assignments.
- **Previews** spend one preview and charge the assignments to `previewLinks` instead of `links`. They spend repository capacity too. A repeated preview therefore costs as much as the first. Applying it spends the usual write capacity.
- **New tags** cost one for `create_tag`. With `createMissingTags`, reserve up to 100 distinct input strings, even if some names exist. Applying an assignment preview reserves 100. A continuation creates none.
- **Rename and deletion requests** cost one confirmation each regardless of hidden impact. The short window matches the approval lifetime. The daily cap bounds repeated snapshots. Fixed windows allow two adjacent bursts, so up to 20 requests per connection or 30 per user could overlap for 15 minutes. Answering a request does not refund capacity.

A 2,300-repository classification with one shared tag spends 500 links on the initial filter and 4,000 on four continuations. A lost response and one duplicate concurrent call bring that to 6,500 links and 3,500 repository slots. The default connection budget covers all seven calls. The repository budget leaves room to preview each of those batches as well.

A separate [rollback test](../tests/mcp-release.ts) previewed all five batches. One continuation preview expired during shutdown. Applying it failed, and the next preview succeeded. The second batch lost its response and was replayed. In total, six previews cost 5,500 preview links. Seven applications including the expired attempt and replay reserved 7,000 links and 700 possible new tags. Both kinds of calls together used 6,500 repository slots. The default budgets covered this flow. Check the 24-hour continuation deadline before starting a larger job.

### Configure writes

`HOSHINO_MCP_WRITE_LIMITS` replaces both lists at build time. Start from [the defaults](../src/config/mcp-limits.ts). Each entry has a unit from the table, a positive integer `limit` and an integer `seconds` from 1 to 86,400. Each scope needs a nonempty list and unique unit/window pairs. Invalid configuration fails the build. The following example cuts the request rates in half while retaining the other controls, using Node with TypeScript support.

```sh
export HOSHINO_MCP_WRITE_LIMITS="$(node --input-type=module -e '
  import { defaultWriteLimits } from "./src/config/mcp-limits.ts"
  for (const budgets of Object.values(defaultWriteLimits)) {
    for (const budget of budgets) {
      if (budget.unit === "requests") budget.limit /= 2
    }
  }
  console.log(JSON.stringify(defaultWriteLimits))
')"
```

Omitting a unit removes that protection. Retain both scopes and all units. Leave room in every relevant window for at least 500 repositories, 1,000 links, 100 possible new tags and 131,072 bytes to support a full batch and its preview. Changing a duration starts a separate window. A lower limit on an existing window applies to usage already recorded.

## What a client receives

HTTP 429 includes a `Retry-After` header in seconds and a JSON-RPC error for the same request ID. If several budgets are spent, the answer names the longest wait. A write refusal says “Hoshino write limit reached”. No budget, last-use timestamp, receipt, preview, pending request, history or continuation changes on a 429. Pause and retry the identical call with the same key after the deadline. Preview and continuation expiry still run. If a preview expired, make a new one. If a selection expired, review completed batches in Activity and select only remaining work.

A write above 128 KiB, above 1,000 explicit links or larger than a whole configured window gets HTTP 413. Reduce the request or correct the configuration. Waiting cannot help. The transport's own body limit also applies.

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "error": {
    "code": -32000,
    "message": "Hoshino read limit reached. Wait 42 seconds, until 2026-12-29T19:36:35.094Z, before retrying this request.",
    "data": { "retryAt": "2026-12-29T19:36:35.094Z", "retryAfterSeconds": 42 }
  }
}
```

`pnpm run rehearse:mcp` drove the real clients through this on December 29, 2026, with a stub model:

| Situation | Codex 0.180.0 | Claude Code 2.1.358 |
| --- | --- | --- |
| A tool call is refused | The model reads the message, including the wait | The model reads the message, including the wait |
| A session starts while refused | Two attempts, then the session continues without Hoshino tools | Two attempts, then the session continues without Hoshino tools |
| A new session after the wait | Works | Works |

Neither client retried the tool call by itself. In the second case the model gets no explanation, so the user only sees that the tools are missing.

## Where usage is counted

Each user has their own `AuthStorage` instance, `agent-usage:<user ID>`, with one entry for all their counters. A Durable Object handles requests for one user in turn, wherever the Worker runs, so parallel requests cannot pass the limit. An alarm deletes the entry when its last window ends, at most 24 hours after the last new window starts. After account deletion, counters under the old internal user and connection IDs can remain that long.

| Alternative | Why not |
| --- | --- |
| [Workers rate limit binding](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) | Counts separately in each Cloudflare location, is eventually consistent, has windows of only 10 or 60 seconds and gives no retry time. |
| D1 | Spends the database allowance this is meant to protect. |
| Memory of the Worker isolate | Each isolate would have its own limit. |
| A new Durable Object class | Cloudflare [blocks rollbacks](https://developers.cloudflare.com/workers/versions-and-deployments/gradual-deployments/with-durable-objects/) to releases from before a class was added. |

If the counter is unavailable, the request fails. Agents never get unlimited access.

## Cost of a request

Measured locally on December 29, 2026 with synthetic data. The storage and D1 figures are billed rows as SQLite reported them.

| Request | Worker requests | Durable Object requests | Durable Object rows written | D1 rows read |
| --- | --- | --- | --- | --- |
| Accepted | 1 | 1 | 1 | Up to 4, plus what the tool reads |
| Refused with 429 | 1 | 1 | 0 | Up to 4 |
| Invalid token | 1 | 0 | 0 | At most 4 |

Authorization reads the live grant without joining sync outcomes. The first request of a new longest window writes three rows and sets an alarm, which Cloudflare bills as one more.

`pnpm run measure:mcp` sends 1,000 requests of each kind, 10 at a time. All six original runs for #112 answered every request as expected, before row budgets were added. The machine has 8 cores and was shared with other work. Its load average was about 6 in the two quiet runs and 11 to 19 around the four busy ones, which also slowed the requests with an invalid token.

| Request | CPU, quiet | CPU, busy | Median, quiet | Median, busy |
| --- | --- | --- | --- | --- |
| Accepted | 1.20 – 1.26 ms | 1.70 – 3.00 ms | 10 – 11 ms | 14 – 38 ms |
| Throttled | 1.10 – 1.18 ms | 1.70 – 2.92 ms | 10 – 11 ms | 16 – 39 ms |
| Invalid token | 1.01 – 1.10 ms | 1.34 – 2.12 ms | 10 – 11 ms | 13 – 21 ms |

The CPU time covers all of workerd, including its local D1 and AuthStorage. It is not a Cloudflare measurement and cannot confirm the 10 ms limit of Workers Free.

### Library reads

On December 29, 2026 we measured local D1 reads for 5,000 synthetic public repositories, 500 owners and 12 tags. We tried zero, half, one and three assignments per repository on average. The table shows two of these libraries with tag access and 100 results per page. In the first, every other repository has one tag. In the second, all repositories share one tag and have two others. The measurements exclude authentication.

| Tool or query | Half tagged | Three tags each | Rows charged |
| --- | --- | --- | --- |
| `get_star` by ID | 4 | 8 | 100 |
| `get_star` by full name | 5 | 9 | 100 |
| `list_tags` | 24 | 24 | 100 |
| `list_filters` | 5,025 | 5,025 | 5,100 |
| `get_library_summary` | 7,513 | 20,024 | 20,100 |
| `search_stars`, first page | 5,252 | 5,809 | 6,100 |
| Second page by starred date | 253 | 810 | 1,100 |
| Page 27 by creation date | 2,852 | 3,409 | 6,100 |
| Rare text match, first page | 10,004 | 10,008 | 11,100 |
| Shared tag, first page | 10,827 | 21,030 | 21,100 |
| Untagged, first page | 7,802 | 20,001 | 21,100 |
| Shared tag or untagged, first page | 12,919 | 16,027 | 21,100 |

#### Why a row budget helps

At 1,000 requests per day a single user could exhaust [D1's five million free daily reads](https://developers.cloudflare.com/d1/platform/pricing/) with summaries alone. The new budgets aim for 10% per connection and 20% per user. At this size a fresh connection can read all 50 ordinary pages for 60,000 estimated rows, or run 23 searches by tag at 100 results each. A user with several connections can still consume their shared budget. Several users together can exhaust the account allowance.

#### How estimates work

Each tool estimates its work before running. One pass always costs 5,000 rows, the reference library measured above. Rounding the actual size to thousands let clients infer hidden records from how many calls fit. Two libraries with identical public stars now cost the same even if one holds thousands of additional private stars. Small libraries pay more than they read. Libraries above the reference size may use more than the estimate.

- A summary uses one pass without tag access. With tag access it reserves four passes and 100 extra rows for up to three assignments per repository on average, tag names and sync information. Filters use one pass and 100 rows.
- Search reserves 100 rows plus ten per requested result. Add one pass for the first count and one for a filter or a later page sorted by creation date. Tag and untagged searches use four passes instead, on every page, to [detect changes](mcp.md#tags-that-change-between-pages).
- An indexed lookup or tag listing costs 100 rows. Protocol setup uses only the request budgets. A call larger than an entire row budget can use it once when fresh. A smaller call may still fit after a large one gets a 429.
- These are estimates. More assignments, many inactive or inaccessible repositories, unusually large catalogs, older snapshots and changing query plans can cost more. Authentication, syncs and ordinary web use also consume D1 rows outside the agent budget.

#### Query changes

A partial index on active and inactive rows missing folded search names removed a third scan of the 5,000 synced repositories. Rare text search previously read about 15,000 rows. Sync no longer scans to count active repositories. The nullable column from migration 0012 stays unused. Earlier improvements carry the total in a cursor, read filter options together and index full names without case. That last index adds one write per synced repository.

## Write costs

Local measurements on December 29, 2026 used migrated, isolated D1 and 5,000 synthetic stars. No production requests or exports were involved. The probes used wider test windows to repeat the same work. The HTTP suite separately verifies the actual defaults.

- **Rows** come from D1 statement and batch metadata for the operation, excluding authentication. For reads that return only raw values, repeat the same SELECT with metadata and count it once. The fixture had 200 catalog tags and one assignment on every other repository. Counts vary slightly with ordering and prior work.
- **CPU** is mean workerd process time in milliseconds for the built Worker over local HTTP, using the same process clock as `pnpm run measure:mcp`. It includes local D1, AuthStorage and transport. The CPU fixture started untagged and used separate groups of repository IDs. We took 50 single edits, 10 ordinary batches per size, eight batches creating 100 tags each and 50 batches using 100 existing tags each. The host was shared and the clock has about 10 ms resolution. Treat single cleanup and preview application timings as coarse estimates.
- **Bytes** are the mean net change in stored column values in the assignment, tag, receipt, history, preview and continuation tables. We summed lengths after casting values to blobs before and after each series. Negative numbers mean a reduction. Indexes, page overhead and free space need extra allowance. A delete need not shrink the database file. Activity and detail reads added no data.

### Edits and recovery

A link is one requested tag on one repository. Batches below use GitHub IDs. The wide case cycles through 100 new multibyte names in individual tag sets, about 120 KB per request. The existing-tag stress case uses 100 distinct IDs per batch and 50-character names in the catalog.

| Operation | D1 reads | D1 writes | Local CPU ms | Net bytes |
| --- | --: | --: | --: | --: |
| Assign 1 × 1 | 231 | 16 | 5.6 | 719 |
| Assign 500 × 1 | 6,219 | 2,511 | 15 | 135,472 |
| Assign 500 × 2 | 9,226 | 5,013 | 19 | 270,574 |
| Assign 500 × 2, wide | 9,813 | 5,709 | 26.3 | 335,369 |
| Assign 500 × 2, 100 existing tags | 10,916 | 5,209 | 29.6 | 292,370 |
| Remove 500 × 2 | 11,225 | 4,013 | 17 | −3,460 |
| Undo that removal | 12,023 | 4,001 | 13 | 156,019 |
| Undo assignment of 500 × 2 | 15,033 | 2,001 | 11 | −155,981 |
| Undo wide assignment | 17,211 | 2,201 | 11.2 | −186,681 |
| Preview untagged filter, first 500 × 1 | 13,706 | 4 | 16 | 48,411 |
| Apply preview | 22,522 | 2,516 | ~10 | 111,442 |
| Continue 500 × 1 | 6,222 | 2,512 | 12.2 | 132,935 |

The filter CPU run used ten previews, one application and nine continuations. A larger frozen selection, denser tagging or a broader catalog can cost more. The small edit read 231 rows in the 200-tag catalog, which is why the read allowance for small lookups remains an estimate.

### Activity and cleanup

The largest retained page here has 50 changes of 1,000 links each with 100 distinct tags per change. The original unbounded cleanup measurements below used synthetic change and receipt timestamps aged past 30 days and a visit to Activity after a Worker restart. The cleanup CPU measurements include that request and the completion check. The rows below count just the history cleanup statements. A second run used 50 one-link changes. The D1 fixture for small cleanup also included one removal, while the CPU and storage fixture included a removal for each addition.

| Operation | D1 reads | D1 writes | Local CPU ms | Net bytes |
| --- | --: | --: | --: | --: |
| Activity with 50 one-link changes | 249 | 0 | 5.5 | 0 |
| Activity with 50 full batches | 5,199 | 0 | 72 | 0 |
| First detail page of a full batch | 412 | 0 | 8 | 0 |
| Undo one of those batches | 15,425 | 2,001 | 23 | −155,981 |
| Original small cleanup | 706 | 204 | ~20 | −56,662 |
| Original cleanup of 50,000 expired links | 165,392 | 55,100 | ~110 | −6,817,190 |

**Current cleanup.** The [hourly schedule](mcp-authorization.md#expiry-and-cleanup) runs through both rollbacks. Authorization commits first. A separate transaction removes expired previews, continuations, confirmation data and receipts. The final transaction considers the ten oldest expired changes, clears their change IDs from surviving assignments, deletes up to 1,000 history links and deletes only changes with no links left. Both steps use the same 1,000 links. Clearing the IDs adds up to 1,000 writes per pass. This also splits a single global deletion across runs. Expired history is already inaccessible. An injected failure rolled back the history transaction while expired access tokens stayed deleted.

Before adding change ID cleanup, we repeated the [#122](https://github.com/fellipeutaka/hoshino/issues/122) 5,000-star trial with 50 full batches. After aging the changes and receipts, we invoked the built Worker's scheduled handler 50 times in Miniflare without other requests. All 50,000 links drained. The local process averaged 3.8 ms CPU per invocation including authorization and local D1. A separate D1 probe counted 4,457 reads and 1,151 writes for the first history pass including 50 receipts. Later passes used 4,311–4,358 reads and 1,101 writes each. Totals were 217,772 reads and 55,100 writes. This trades extra reads for smaller transactions. The extra step to clear change IDs was added after these measurements. Recheck cleanup costs before rollout. The repeated full Activity page measured 42 ms and undo 16 ms locally.

**Release risk.** At one scheduled pass per hour, the ceiling is 24,000 expired links and 240 changes per day before additional traffic-triggered runs. A 50,000-link backlog like this one takes 50 hourly runs in an idle installation. Temporary state, authorization cascades and immediate account deletion have separate costs. Verify deployed CPU, cron delivery and shared D1 headroom with multiple owners, including recovery, cleanup and sync. Keep writes off until the backlog drains under sustained load.

### Why these bounds

- The old 500 × 20 case with 100 new tags wrote 50,709 rows, read 63,813 and added about 2.78 MB of values per call. Three local HTTP trials with 1.46 MB inputs averaged 203 ms CPU. Undo needed 161,211 reads, 20,201 writes and about 113 ms CPU. Two such edits exceed [D1's 100,000 free writes per day](https://developers.cloudflare.com/d1/platform/pricing/). Keep 500 repositories, cap links at 1,000 and reject bodies above 128 KiB. The tested 120 KB wide batch fits. The minute byte budgets admit four or six maximum bodies.
- Even 1,000 links can name 1,000 different existing tags. That trial wrote 7,009 rows and added about 490 KB per call. Opening ten such changes averaged 148 ms CPU. Limiting batches to 100 distinct tags bounds a full Activity page to 5,000 recorded tag names. The 72 ms local result still requires deployed verification.
- A typical addition costs about five writes per link. The daily budgets target roughly 40,000 and 50,000 writes per connection and user before tag creation, receipts, undo and cleanup. A hundred new tags added about 700 writes. The separate creation budgets allow roughly 5,600 or 7,000 more. Small requests have fixed costs, so the daily request ceilings also constrain many one-link edits. The connection burst allows a page of 50 small changes. The user burst limits simultaneous clients. Preview links use a separate allowance sized for a rehearsal of the same work. A 5-minute preview window limits live snapshots.
- At 5,000 assignments a pending rename or deletion can store about 195 KB and read about 10,000 rows. Ten pending snapshots are about 1.95 MB. An approved deletion and its undo can each write another 20,000 rows. After migration 0017 a local probe of a rename on 5,000 stars measured 20,020 reads and 10,010 writes in the approval batches, including the repository history. Rename undo used 6 reads and 3 writes in its batch. These figures exclude standalone lookups. Assignment edits probe a partial index and invalidate each matching pending snapshot only once. Budget for cleanup of rename links as well as deletion links. Never charge the actual hidden impact to the agent. Monitor owner actions separately.
- These are per-owner safeguards. Even one owner doing substantial recovery alongside sync or cleanup can exhaust the free allowance. Keep production writes disabled until an authorized isolated deployment confirms Worker CPU below the 10 ms Free limit, D1 capacity and storage headroom across users. If it fails, reduce the affected bounds or change capacity and repeat the five-batch, Activity, cleanup and recovery checks.

## Limits of this protection

- **Requests refused with 429 still cost** one Worker request, one Durable Object request and up to four D1 rows. A client that ignores the wait can still use up the daily Worker requests. Revoking its connection saves only the Durable Object request.
- **Only the edge can stop that.** Cloudflare's Free plan includes [one rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/), per IP address over 10 seconds. None is configured.
- **Not deployed.** Everything ran in local workerd, not on Cloudflare's network.

## Monitoring

Each counted or refused request logs one line, following the [manual sync diagnostics](monitoring.md#count-manual-sync-outcomes). It never includes a user, connection, client, tool, repository, tag or request body.

```json
{ "event": "mcp_request", "budget": "read", "outcome": "accepted" }
{ "event": "mcp_request", "budget": "read", "outcome": "throttled", "scope": "user", "unit": "rows", "seconds": 86400 }
{ "event": "mcp_request", "budget": "write", "outcome": "throttled", "scope": "connection", "unit": "links", "seconds": 86400 }
{ "event": "mcp_request", "budget": "write", "outcome": "oversized", "unit": "bytes" }
```

Count by `budget`, `outcome`, `scope`, `unit` and `seconds` to see which limit is reached. Workers Logs are off in production, so there these lines are visible only in a live log session.

Compare [Worker and D1 metrics](monitoring.md) with the baseline before opening access. Watch CPU and errors, database rows read and written, storage growth over the 30-day window, cleanup failures and Durable Object usage. If requests keep arriving before retry deadlines, revoke the affected connection. If shared capacity is at risk, stop new agent writes, preserve D1 and AuthStorage and verify Activity, cleanup and undo. Resume only after capacity recovers and the limits fit the traffic. Never dump requests or credentials to diagnose a spike.

## Tests

`tests/mcp-limits.ts`, part of `pnpm run test:mcp`, checks the built Worker over HTTP: concurrent refusal, refusal before a repository lookup, recovery after the stated wait, two owners, a shared user budget, a Worker restart, independence from the web app and the complete log output. It also checks identical read throttling with 2,000 extra hidden stars, independent write limits, byte and assignment boundaries, repeated previews, pending requests, safe retries and unchanged continuation progress. `tests/mcp-continuations.ts` covers 2,300 repositories in five batches with lost and simultaneous responses. `tests/auth-storage.workers.test.ts` checks counting, cost and cleanup. `tests/mcp-read-costs.workers.test.ts` compares per-page charges against local D1 rows with 5,000 synthetic repositories, including cursor pages and heavily tagged libraries.
