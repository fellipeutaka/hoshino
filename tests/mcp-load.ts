// Measures what agent requests cost, to choose their limits. Run it after a
// build with `pnpm run measure:mcp`. See docs/mcp-limits.md for the results.
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import type { TestContext } from "node:test";

import type { Miniflare } from "miniflare";

import type { AgentLimits } from "#/config/mcp-limits.ts";

import {
  callMcp,
  connect,
  setAgentOptions,
  signInBrowser,
  startAgentWorker,
} from "./fixtures/mcp-client.ts";

const requests = 1000;
const concurrency = 10;

const allow = (count: number): AgentLimits => ({
  connection: [{ requests: count, seconds: 86_400 }],
  user: [{ requests: count, seconds: 86_400 }],
});

/** CPU seconds used so far by workerd, which also runs D1 and AuthStorage. */
function cpuSeconds() {
  const table = execFileSync("ps", ["-Ao", "ppid=,cputime=,command="], {
    encoding: "utf-8",
  });

  let total = 0;

  for (const line of table.split("\n")) {
    const [parent, time, ...command] = line.trim().split(/\s+/u);

    if (
      Number(parent) === process.pid &&
      command.join(" ").includes("workerd")
    ) {
      let seconds = 0;

      for (const part of time.split(":")) {
        seconds = seconds * 60 + Number(part);
      }

      total += seconds;
    }
  }

  return total;
}

async function measure(
  t: TestContext,
  label: string,
  app: Miniflare,
  token: string
) {
  const statuses = new Map<number, number>();
  const times: number[] = [];

  async function send(count: number) {
    for (let sent = 0; sent < count; sent += 1) {
      const start = performance.now();

      // oxlint-disable-next-line no-await-in-loop -- One client sends in turn.
      const response = await callMcp(app, token, {
        tool: { name: "get_library_summary", arguments: {} },
      });

      // oxlint-disable-next-line no-await-in-loop -- As above.
      await response.text();
      times.push(performance.now() - start);
      statuses.set(response.status, (statuses.get(response.status) ?? 0) + 1);
    }
  }

  const sendAll = async (count: number) => {
    await Promise.all(
      Array.from({ length: concurrency }, async () => {
        await send(count / concurrency);
      })
    );
  };

  await sendAll(requests / 5);
  statuses.clear();
  times.length = 0;

  const cpu = cpuSeconds();
  await sendAll(requests);
  const perRequest = ((cpuSeconds() - cpu) * 1000) / requests;
  times.sort((a, b) => a - b);

  const answers = [...statuses].map(
    ([status, count]) => `${count} x ${status}`
  );

  t.diagnostic(
    [
      `${label}: ${answers.join(", ")}`,
      `${perRequest.toFixed(2)} ms CPU each`,
      `${times[requests / 2].toFixed(1)} ms median`,
      `${times[requests * 0.99].toFixed(1)} ms p99`,
    ].join("; ")
  );
}

void test("cost of agent requests", async (t) => {
  let logged = 0;

  // Printing every line would slow the measurement down.
  const quiet = {
    onLog: () => {
      logged += 1;
    },
  };

  const app = await startAgentWorker(t, {
    ...quiet,
    readLimits: allow(1_000_000),
  });

  const { tokens } = await connect(app, await signInBrowser(app));
  await measure(t, "accepted", app, tokens.access_token);

  await setAgentOptions(app, { ...quiet, readLimits: allow(1) });
  await measure(t, "throttled", app, tokens.access_token);
  await measure(t, "unauthorized", app, "unknown");
  t.diagnostic(`${logged} lines logged`);
});
