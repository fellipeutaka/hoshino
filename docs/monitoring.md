# Monitor Hoshino

The maintainer performs manual checks and receives incident reports privately. No automated notifications are configured by this procedure. Keep the contact details, account and resource identifiers, dashboards, and incident notes private. Share only time windows, aggregate counts, percentages and actions. Never attach raw events, headers, URLs, credentials, session or user details, repository metadata, tag values, SQL or exception text.

## Workers Free allowances

The maintainer confirmed **Workers Free**. Recheck **Billing → Subscriptions** in the [Cloudflare dashboard](https://dash.cloudflare.com/) after a plan change. Compare the account totals across applications against these [Workers Free limits](https://developers.cloudflare.com/workers/platform/pricing/) and product allowances checked on 2026-12-28. Daily counters reset at 00:00 UTC. Storage persists across resets.

| Meter | Allowance | Review at 80% | Escalate at 95% |
| --- | --- | --- | --- |
| Worker inbound requests | 100,000/day | 80,000 | 95,000 |
| Worker CPU per invocation | 10 ms | 8 ms | 9.5 ms |
| [D1](https://developers.cloudflare.com/d1/platform/pricing/) rows read | 5 million/day | 4 million | 4.75 million |
| D1 rows written | 100,000/day | 80,000 | 95,000 |
| D1 storage per [database](https://developers.cloudflare.com/d1/platform/limits/) | 500 MB | 400 MB | 475 MB |
| D1 storage per account | 5 GB | 4 GB | 4.75 GB |
| [Durable Objects](https://developers.cloudflare.com/durable-objects/platform/pricing/) requests | 100,000/day | 80,000 | 95,000 |
| Durable Objects duration | 13,000 GB-s/day | 10,400 GB-s | 12,350 GB-s |
| Durable Objects SQLite rows read | 5 million/day | 4 million | 4.75 million |
| Durable Objects SQLite rows written | 100,000/day | 80,000 | 95,000 |
| Durable Objects SQLite storage [per object](https://developers.cloudflare.com/durable-objects/platform/limits/) | 1 GB | 0.8 GB | 0.95 GB |
| Durable Objects SQLite storage per account | 5 GB | 4 GB | 4.75 GB |
| [Observability](https://developers.cloudflare.com/observability/pricing/) shared ingestion, if enabled | 0.5 GB/day, 7 days retained | 0.4 GB | 0.475 GB |

- Cloudflare serves [static assets](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/) directly for free with unlimited requests. If a request invokes Worker code first, it counts toward the Worker request allowance even when the response is a static asset.
- Worker CPU excludes time waiting for GitHub. Outbound subrequests do not add inbound Worker requests. Each session RPC on an `AuthStorage` stub and each cleanup alarm invocation counts as a Durable Object request. Duration covers active or non-hibernatable time at 128 MB per object. Each `setAlarm()` writes one SQLite row. Expiry scans, deletes and index updates also consume rows. Track these separately from D1.
- Free exhaustion can interrupt sync or authentication. Free log ingestion stops at the daily limit. Check account usage and **Billing → Billable Usage** for unexpected charges.

## Repeatable dashboard check

Check daily and at each release. During rollout or an incident check every five minutes, allowing for reporting lag. Review the complete interval since the last check for missed spikes. A manual review detects past incidents only and depends on retention.

1. Open [Workers & Pages → Worker → Metrics](https://developers.cloudflare.com/workers/observability/metrics-and-analytics/). Select HTTP traffic and compare the same UTC window before and after deployment. Inspect invocations, responses by status, errors by outcome and version, and CPU time P99. Compare exceptions, exceeded resources and internal failures with HTTP 5xx separately. A handled 5xx can be a successful runtime invocation. Exclude client disconnects and expected 4xx responses.
2. Open [D1 → database bound as DB → Metrics](https://developers.cloudflare.com/d1/observability/metrics-analytics/). Read rows scanned, rows written, storage bytes and latency. Query counts and result sizes cannot predict billed rows. Compare rows per sync against a similar traffic window, accounting for other library activity.
3. Open [Durable Objects → AuthStorage namespace → Metrics](https://developers.cloudflare.com/durable-objects/observability/metrics-and-analytics/). Compare requests, errors, duration, SQLite reads, writes and stored bytes against account usage. Investigate changes alongside sign-ins, session refreshes and cleanup alarms. Use billing totals for meters unavailable in the namespace view. Investigate SQLite storage errors such as `SQLITE_FULL` even when account usage is low. A single object can reach 1 GB and reject writes before the account reaches 5 GB. Namespace totals alone cannot identify which object reached its limit.
4. In a private log record the UTC interval, counts, denominators, utilization by meter and next check. Compare consumption since reset with elapsed time in the period. For example, 80,000 of 100,000 daily writes is 80%. Check current storage against capacity. Treat missing or sampled data as incomplete.

## Count manual sync outcomes

Each authenticated manual sync that reaches the handler and returns or throws emits one structured diagnostic, for example `{"event":"manual_sync","outcome":"success"}`. Requests rejected by authentication and runtime terminations can bypass this signal.

Where [Workers Logs](https://developers.cloudflare.com/workers/observability/logs/workers-logs/) are already available, use **Workers & Pages → Worker → Observability → Overview** and the [Query Builder](https://developers.cloudflare.com/workers/observability/query-builder/). Choose **Visualization → Count**. Scope the query to this Worker and combine these two filters with **AND**.

- `event` **Equals** `manual_sync`
- `outcome` **Regex** `^(success|partial|github_rate_limited|local_throttled|reconnect_required|service_failure)$`

Group by `outcome` only. Read the summary for the last complete 5 and 15 minutes. Do not open raw events or export logs.

- Count only `service_failure` in the numerator. Sum all six outcomes for the denominator.
- `success` and `partial` both return a sync snapshot. Partial results include unavailable enrichment, even if the enrichment request hit a limit.
- `github_rate_limited` means the GitHub listing was rate limited. `local_throttled` identifies the local `SYNC_COOLDOWN` error (HTTP 429) when a cooldown is enforced before the GitHub request. The diagnostic itself imposes no limit. `reconnect_required` calls for signing in again.

The application does not enable log storage or alerts here. Without stored diagnostics, continue checking Worker Metrics and mark the sync breakdown unavailable. Never infer the source of a 429 from its status alone. Before any separate decision to enable Workers Logs, review all other console output and exception collection. Keep automatic invocation logs off (`observability.logs.invocationLogs: false` in the Cloudflare CLI configuration) to avoid capturing request and response details. Query filters alone cannot prevent collection.

## Count agent requests

With agent access on, each authenticated request to `/mcp` logs `{"event":"mcp_request"}` with its outcome. Group by `outcome`, `scope` and `seconds` in the same way. A `throttled` request is an expected 429, not a failure. See [MCP limits](mcp-limits.md) for the budgets and what each request costs.

Check the hourly scheduled event at minute 17 UTC even when agent access is off. Search for `[Agent authorization] Cleanup failed` and `[Agent history] Cleanup failed` separately. The Worker catches database errors to protect private data, so a completed event alone does not establish that both succeeded. Check D1 usage and the age and count of expired rows using aggregates only. If the backlog grows or threatens capacity, [pause writes](mcp-release.md#rollback), preserve owner recovery, restore capacity and confirm later runs drain it.

## Agreed thresholds

Apply each error rule independently to runtime failures per HTTP invocation, 5xx per HTTP response and service failures per manual sync attempt. The signals can overlap, so never sum them.

- Investigate **3 or more failures in 5 minutes** or **at least 1% in 15 minutes with at least 100 requests** in that same population. Use rolling windows. Track partial syncs, GitHub limits, local throttling and reconnect requests separately.
- **Review at 80%** of any account allowance or capacity limit. **Escalate at 95%**. For Free CPU compare P99 against the per-invocation ceiling as a warning. Review early if the current pace predicts exhaustion before reset.

## Respond and stand down

1. Notify the maintainer privately with the affected signal, interval, baseline, observed value and projected reset or cost. Confirm data freshness, scope and deployment timing. Check [Cloudflare](https://www.cloudflarestatus.com/) and [GitHub](https://www.githubstatus.com/) status.
2. For service failures reproduce with synthetic data locally. For throttling respect retry guidance and avoid repeated syncs. For partial syncs investigate enrichment while preserving known repository facts. For a usage spike compare request growth with CPU and row growth, then check recent reconciliation, query, index or session changes.
3. At escalation pause rollout. If needed use approved ingress controls or revert a compatible recent release following the [deployment guidance](deployment.md#deploy-a-new-installation). Preserve the database and session namespace. Obtain approval before raising spending limits or changing plan.
4. Confirm recovery across two complete 15-minute windows and check that usage growth has stabilized. To stop manual alerts, remove the private check reminder and record the reason, owner and review date. If a separate Cloudflare alert was previously configured, open **Notifications**, locate the matching policy, switch it off and verify it is disabled. Leave other policies and destinations unchanged. Do not enable alerts or send test notifications.

## Verify locally

Run this drill from a development checkout with dependencies installed. The Worker tests stub GitHub, use synthetic credentials and run against isolated D1 and SQLite-backed session storage. No Cloudflare account, alert destination or deployed failure is needed.

```sh
pnpm test tests/library.workers.test.ts tests/manual-sync-rpc.test.ts -t 'sync diagnostic' --maxWorkers=1 --reporter=verbose
```

Expect six passing cases. A successful private repository sync returns a count of one and emits only `success`. A simulated GitHub listing failure (503) returns HTTP 500 and emits only `service_failure`. A failed enrichment returns a partial snapshot, GitHub throttling returns HTTP 429, a simulated local `SYNC_COOLDOWN` returns HTTP 429 with `local_throttled`, and a reconnect error returns HTTP 412. The tests compare the entire diagnostic for each attempt, including the number of messages. This checks the application signal locally. Dashboard delivery depends on the operator's logging configuration.
