# MCP read limits

Hoshino limits how many requests agents can send, so a looping agent cannot use up the Worker and D1 allowance everyone shares. This covers [#112](https://github.com/fellipeutaka/hoshino/issues/112). The defaults are provisional until [#113](https://github.com/fellipeutaka/hoshino/issues/113) measures the finished read tools.

## Limits

| Budget                                | Per minute | Per day |
| ------------------------------------- | ---------- | ------- |
| One connection                        | 60         | 500     |
| All connections of one user, together | 120        | 1,000   |

- **What counts:** every request to `/mcp` with a valid token, including the ones clients send to start a session. Codex sends three before its first tool call and Claude Code sends two. Requests without a valid token are refused earlier and count for nobody.
- **Windows** start at the first request and reset completely when they end. The daily window is 24 hours from that request, not a calendar day.
- **Refused requests do not count.** Retrying early never extends the wait.
- **Batches are refused** with HTTP 400. Older protocol revisions allow up to 100 calls in one request, which would count as one.
- **The web app and manual sync** use none of these budgets.

To change the limits, export `HOSHINO_MCP_READ_LIMITS` before starting development or building. Each list can hold any number of windows of up to 86,400 seconds. An invalid value fails the build.

```sh
export HOSHINO_MCP_READ_LIMITS='{
  "connection": [{ "requests": 60, "seconds": 60 }, { "requests": 500, "seconds": 86400 }],
  "user": [{ "requests": 120, "seconds": 60 }, { "requests": 1000, "seconds": 86400 }]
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
| Accepted | 1 | 1 | 1 | 3, plus what the tool reads |
| Refused with 429 | 1 | 1 | 0 | 3 |
| Invalid token | 1 | 0 | 0 | At most 3 |

The first request of a new longest window writes three rows and sets an alarm, which Cloudflare bills as one more.

`pnpm run measure:mcp` sends 1,000 requests of each kind, 10 at a time. All six runs answered every request as expected. The machine has 8 cores and was shared with other work. Its load average was about 6 in the two quiet runs and 11 to 19 around the four busy ones, which also slowed the requests with an invalid token.

| Request | CPU, quiet | CPU, busy | Median, quiet | Median, busy |
| --- | --- | --- | --- | --- |
| Accepted | 1.20 – 1.26 ms | 1.70 – 3.00 ms | 10 – 11 ms | 14 – 38 ms |
| Throttled | 1.10 – 1.18 ms | 1.70 – 2.92 ms | 10 – 11 ms | 16 – 39 ms |
| Invalid token | 1.01 – 1.10 ms | 1.34 – 2.12 ms | 10 – 11 ms | 13 – 21 ms |

The CPU time covers all of workerd, including its local D1 and AuthStorage. It is not a Cloudflare measurement and cannot confirm the 10 ms limit of Workers Free.

### Library reads

D1 rows on a library of 5,000 repositories, half of them tagged. Search pages have 100 repositories. A sync ends a cursor, so later pages reuse the total of the first one and skip the count. Tags can change without a sync, so a search by tag reads its matches again on every page to [detect that](mcp.md#tags-that-change-between-pages).

| Query | D1 rows read | Calls until the [5 million daily rows](https://developers.cloudflare.com/d1/platform/pricing/) of Workers Free are gone |
| --- | --- | --- |
| `get_star` by GitHub ID | 1 | Not a concern |
| `get_star` by name | 2 | Not a concern |
| `search_stars`, first page | 5,250 | 950 |
| `search_stars`, later page by starred date or star count | 255 | 19,600 |
| `search_stars`, page 27 by creation date | 2,850 | 1,750 |
| `search_stars` with text, first page | 15,000 | 333 |
| `search_stars` by one tag with 250 repositories, any page | 5,500 | 900 |
| `search_stars` for untagged repositories, any page | 7,900 | 630 |
| `search_stars` by tag or untagged together, any page | 13,000 | 380 |
| `get_library_summary` | 5,000 | 1,000 |
| `get_library_summary` with `tags:read` | 7,519: 5,000 repositories, 2,500 tag assignments and 19 to list 10 tags | 660 |
| `list_filters` | 5,000, plus one per tag with `tags:read` | 1,000 |
| Web app, first page | 5,100 | 980 |
| Web app, page 100 | 7,500 | 667 |

**D1 rows run out first.** A user at the daily limit uses 1% of the 100,000 daily Worker and Durable Object requests. With 5,000 repositories they could still read all of D1's daily rows. Most of these queries scan the library, so cost should shrink in proportion to its size.

Agents usually call `get_library_summary` first, so it reads each repository and each tag assignment once and counts them in the Worker. With 7,500 assignments instead of 2,500, it reads 12,519 rows. These alternatives read more on the same library:

| Alternative for the summary with tags | D1 rows read |
| --- | --- |
| Group the repositories in SQLite, which reads its sorted copy again | 5,000 more |
| Look up the tags of each repository | 9,999 |
| Check in SQLite that each assignment belongs to a readable repository | 10,019 |

Three changes in #109 brought these numbers down:

| Change | Before | After |
| --- | --- | --- |
| Carry `total` in the cursor instead of counting on every page | 5,255 rows for a later page | 255 |
| Read filter options in one scan | 20,000 rows | 5,000 |
| Index full names without case | 5,000 rows for a lookup by name | 2 |

The index has a price. A sync rewrites every index entry of a repository, so it now writes five rows for each repository instead of four. That is 25,000 rows for 5,000 repositories, a quarter of the 100,000 rows Workers Free can write in a day.

Before release, #113 should make the remaining scans cheaper or tighten the budgets:

1. Make text search cheaper. It reads the library three times: for names without folded search text, for the count and for the page. A migration that folds the remaining names would remove the first.
2. Add a budget of rows or repositories. `AuthStorage.spend` accepts an `amount` per budget for this.
3. Otherwise lower the daily limits.

## Limits of this protection

- **Refused requests still cost** one Worker request, one Durable Object request and three D1 rows. A client that ignores the wait can still use up the daily Worker requests. Revoking its connection saves only the Durable Object request.
- **Only the edge can stop that.** Cloudflare's Free plan includes [one rate limiting rule](https://developers.cloudflare.com/waf/rate-limiting-rules/), per IP address over 10 seconds. None is configured.
- **Not deployed.** Everything ran in local workerd, not on Cloudflare's network.

## Monitoring

Each counted or refused request logs one line, following the [manual sync diagnostics](monitoring.md#count-manual-sync-outcomes). It never includes a user, connection, client, tool, repository, tag or request body.

```json
{ "event": "mcp_request", "budget": "read", "outcome": "accepted" }
{ "event": "mcp_request", "budget": "read", "outcome": "throttled", "scope": "user", "seconds": 86400 }
```

Count by `outcome`, `scope` and `seconds` to see which limit is reached. Workers Logs are off in production, so there these lines are visible only in a live log session.

## Tests

`tests/mcp-limits.ts`, part of `pnpm run test:mcp`, checks the built Worker over HTTP: concurrent refusal, refusal before a repository lookup, recovery after the stated wait, two owners, a shared user budget, a Worker restart, independence from the web app and the complete log output. `tests/auth-storage.workers.test.ts` checks counting, cost and cleanup.
