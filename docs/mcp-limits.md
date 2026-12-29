# MCP read limits

Hoshino limits both requests and estimated D1 rows. [#112](https://github.com/fellipeutaka/hoshino/issues/112) covers request limits and [#113](https://github.com/fellipeutaka/hoshino/issues/113) adds the row budgets for the [read-only release](mcp-release.md).

## Limits

| Budget | Requests per minute | Requests per day | Estimated rows per day |
| --- | --- | --- | --- |
| One connection | 60 | 500 | 500,000 |
| All connections of one user, together | 120 | 1,000 | 1,000,000 |

- **What counts:** every request to `/mcp` with a valid token, including the ones clients send to start a session. Codex sends three before its first tool call and Claude Code sends two. Requests without a valid token are refused earlier and count for nobody.
- **Windows** start at the first request and reset completely when they end. The daily window is 24 hours from that request, not a calendar day.
- **Requests refused with 429 do not count.** Retrying early never extends the wait.
- **Batches are refused** with HTTP 400. Older protocol revisions allow up to 100 calls in one request, which would count as one.
- **The web app and manual sync** use none of these budgets.

To change the limits, export `HOSHINO_MCP_READ_LIMITS` before starting development or building. This replaces both lists. Keep both units in each list to retain both protections. Windows can last up to 86,400 seconds. An invalid value fails the build.

```sh
export HOSHINO_MCP_READ_LIMITS='{
  "connection": [{ "requests": 60, "seconds": 60 }, { "requests": 500, "seconds": 86400 }, { "rows": 500000, "seconds": 86400 }],
  "user": [{ "requests": 120, "seconds": 60 }, { "requests": 1000, "seconds": 86400 }, { "rows": 1000000, "seconds": 86400 }]
}'
```

## What a client receives

HTTP 429 with a `Retry-After` header in seconds and a JSON-RPC error for the same request ID. If several budgets are spent, the answer names the longest wait.

```json
{
  "jsonrpc": "2.0",
  "id": 7,
  "error": {
    "code": -32000,
    "message": "Hoshino read limit reached. Wait 42 seconds, until 2026-12-29T19:36:35.094Z, before calling any Hoshino tool again.",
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

Authorization now also looks up the latest sync by user ID. The first request of a new longest window writes three rows and sets an alarm, which Cloudflare bills as one more.

`pnpm run measure:mcp` sends 1,000 requests of each kind, 10 at a time. All six original runs for #112 answered every request as expected, before the row budgets and sync lookup were added. The machine has 8 cores and was shared with other work. Its load average was about 6 in the two quiet runs and 11 to 19 around the four busy ones, which also slowed the requests with an invalid token.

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

Each committed sync counts active repositories, including hidden ones. Authorization reads that count alongside the grant. The Worker rounds up to the next thousand with a minimum of 1,000 and assumes 5,000 until a sync records the size. A client observing refusals may infer a size range. It never receives the stored count. Each tool declares how many passes it may need before running.

- A summary uses one pass without tag access. With tag access it reserves four passes and 100 extra rows for up to three assignments per repository on average, tag names and sync information. Filters use one pass and 100 rows.
- Search reserves 100 rows plus ten per requested result. Add one pass for the first count and one for a filter or a later page sorted by creation date. Tag and untagged searches use four passes instead, on every page, to [detect changes](mcp.md#tags-that-change-between-pages).
- An indexed lookup or tag listing costs 100 rows. Protocol setup uses only the request budgets. A call larger than an entire row budget can use it once when fresh. A smaller call may still fit after a large one gets a 429.
- These are estimates. More assignments, many inactive or inaccessible repositories, unusually large catalogs, older snapshots and changing query plans can cost more. Authentication, syncs and ordinary web use also consume D1 rows outside the agent budget.

#### Query changes

A partial index on active and inactive rows missing folded search names removed a third scan of the 5,000 synced repositories. Rare text search previously read about 15,000 rows. Storing the active count adds one scan per committed sync. Earlier improvements carry the total in a cursor, read filter options together and index full names without case. That last index adds one write per synced repository.

## Limits of this protection

- **Refused requests still cost** one Worker request, one Durable Object request and up to four D1 rows. A client that ignores the wait can still use up the daily Worker requests. Revoking its connection saves only the Durable Object request.
- **Only the edge can stop that.** Cloudflare's Free plan includes [one rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/), per IP address over 10 seconds. None is configured.
- **Not deployed.** Everything ran in local workerd, not on Cloudflare's network.

## Monitoring

Each counted or refused request logs one line, following the [manual sync diagnostics](monitoring.md#count-manual-sync-outcomes). It never includes a user, connection, client, tool, repository, tag or request body.

```json
{ "event": "mcp_request", "budget": "read", "outcome": "accepted" }
{ "event": "mcp_request", "budget": "read", "outcome": "throttled", "scope": "user", "unit": "rows", "seconds": 86400 }
```

Count by `outcome`, `scope`, `unit` and `seconds` to see which limit is reached. Workers Logs are off in production, so there these lines are visible only in a live log session.

## Tests

`tests/mcp-limits.ts`, part of `pnpm run test:mcp`, checks the built Worker over HTTP: concurrent refusal, refusal before a repository lookup, recovery after the stated wait, two owners, a shared user budget, a Worker restart, independence from the web app and the complete log output. `tests/auth-storage.workers.test.ts` checks counting, cost and cleanup. `tests/mcp-read-costs.workers.test.ts` compares charges against local D1 rows with 1,000 synthetic repositories, including cursor pages and heavily tagged libraries.
