import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { inspect } from "node:util";

import type { Miniflare, Response as WorkerResponse } from "miniflare";
import { z } from "zod";

import type { AgentLimits } from "#/config/mcp-limits.ts";

import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import { signIn } from "./fixtures/app-session.ts";
import { syncCooldownSeconds } from "./fixtures/app-worker.ts";
import { secondGithub } from "./fixtures/github-oauth.ts";
import {
  callMcp,
  callTool,
  canonical,
  connect,
  eventually,
  resource,
  resultOf,
  setAgentOptions,
  signInBrowser,
  startAgentWorker,
} from "./fixtures/mcp-client.ts";

const tool = { name: "get_library_summary", arguments: {} };

/** Read how long a refused call must wait, checking every place that says it. */
async function waitOf(response: WorkerResponse) {
  const text = await response.text();
  assert.equal(response.status, 429, text);

  const { id, error } = z
    .object({
      id: z.number().nullable(),
      error: z.object({
        message: z.string(),
        data: z.object({
          retryAt: z.iso.datetime(),
          retryAfterSeconds: z.int().positive(),
        }),
      }),
    })
    .parse(JSON.parse(text));

  const wait = Number(response.headers.get("retry-after"));
  assert.equal(id, 1);
  assert.equal(error.data.retryAfterSeconds, wait);
  assert.match(error.message, new RegExp(`\\b${wait} seconds\\b`, "u"));
  assert.ok(
    Math.abs(Date.parse(error.data.retryAt) - Date.now()) <= wait * 1000
  );

  return wait;
}

async function callTogether(app: Miniflare, token: string, count: number) {
  return await Promise.all(
    Array.from(
      { length: count },
      async () => await callMcp(app, token, { tool })
    )
  );
}

const statusesOf = (responses: WorkerResponse[]) =>
  responses.map(({ status }) => status).toSorted((a, b) => a - b);

void test("concurrent calls beyond a connection's budget are told when to retry", async (t) => {
  const app = await startAgentWorker(t, {
    readLimits: {
      connection: [{ requests: 5, seconds: 60 }],
      user: [{ requests: 100, seconds: 60 }],
    },
  });

  const { tokens } = await connect(app, await signInBrowser(app));

  const responses = await callTogether(app, tokens.access_token, 12);

  const accepted = responses.filter(({ status }) => status === 200);
  const refused = responses.filter(({ status }) => status !== 200);
  assert.equal(accepted.length, 5);

  for (const wait of await Promise.all(refused.map(waitOf))) {
    assert.ok(wait <= 60);
  }

  for (const result of await Promise.all(accepted.map(resultOf))) {
    assert.ok(result.structuredContent);
  }
});

void test("waiting as told restores the whole budget, even after early retries", async (t) => {
  const app = await startAgentWorker(t, {
    readLimits: {
      connection: [{ requests: 3, seconds: 2 }],
      user: [{ requests: 100, seconds: 60 }],
    },
  });

  const { tokens } = await connect(app, await signInBrowser(app));
  const token = tokens.access_token;
  assert.deepEqual(
    statusesOf(await callTogether(app, token, 3)),
    [200, 200, 200]
  );

  const wait = await waitOf(await callMcp(app, token, { tool }));
  const deadline = Date.now() + wait * 1000;
  assert.deepEqual(
    statusesOf(await callTogether(app, token, 3)),
    [429, 429, 429]
  );

  await setTimeout(deadline - Date.now());
  assert.deepEqual(
    statusesOf(await callTogether(app, token, 4)),
    [200, 200, 200, 429]
  );
});

void test("connections share their user's budget but not another owner's", async (t) => {
  const app = await startAgentWorker(t, {
    readLimits: {
      connection: [{ requests: 4, seconds: 60 }],
      user: [{ requests: 6, seconds: 60 }],
    },
  });

  const cookie = await signInBrowser(app);
  const first = await connect(app, cookie, "First agent");
  const second = await connect(app, cookie, "Second agent");
  const other = await connect(app, await signInBrowser(app, secondGithub));

  // The first connection's refused calls must not use what the user shares.
  assert.equal(
    statusesOf(await callTogether(app, first.tokens.access_token, 10)).filter(
      (status) => status === 200
    ).length,
    4
  );
  assert.deepEqual(
    statusesOf(await callTogether(app, second.tokens.access_token, 4)),
    [200, 200, 429, 429]
  );

  const third = await connect(app, cookie, "Third agent");
  await waitOf(await callMcp(app, third.tokens.access_token, { tool }));

  assert.deepEqual(
    statusesOf(await callTogether(app, other.tokens.access_token, 5)),
    [200, 200, 200, 200, 429]
  );
});

void test("the longest exhausted budget decides the wait", async (t) => {
  const app = await startAgentWorker(t, {
    readLimits: {
      connection: [
        { requests: 2, seconds: 5 },
        { requests: 2, seconds: 3600 },
      ],
      user: [{ requests: 2, seconds: 60 }],
    },
  });

  const { tokens } = await connect(app, await signInBrowser(app));
  await callTogether(app, tokens.access_token, 2);
  const wait = await waitOf(await callMcp(app, tokens.access_token, { tool }));
  assert.ok(wait > 3500 && wait <= 3600, String(wait));
});

void test("a refused repository lookup never reaches the library", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t, {
    readLimits: {
      connection: [{ requests: 3, seconds: 60 }],
      user: [{ requests: 4, seconds: 60 }],
    },
  });

  const lookup = {
    tool: { name: "get_star", arguments: { repository: "acme/rocket" } },
  };

  const owner = await alice(starred(1, "acme/rocket"));
  const other = await bob(starred(2, "acme/rocket"));
  const [first, second] = [await owner.connect(), await owner.connect()];
  const elsewhere = await other.connect();

  const responses = await Promise.all(
    [first, first, first, first, first, second, second, second].map(
      async (token) => await callMcp(app, token, lookup)
    )
  );

  assert.deepEqual(
    statusesOf(responses),
    [200, 200, 200, 200, 429, 429, 429, 429]
  );

  // Without the table, only a call that skips the library can answer as usual.
  const db = await app.getD1Database("DB");
  await db.prepare("ALTER TABLE star RENAME TO missing").run();
  await waitOf(await callMcp(app, first, lookup));
  await waitOf(await callMcp(app, second, lookup));

  const { isError } = await callTool(app, elsewhere, "get_star", {
    repository: "acme/rocket",
  });

  assert.equal(isError, true);
});

void test("reading the library uses a budget of rows that grows with its size", async (t) => {
  const day = 86_400;

  const { app, alice, bob } = await startLibraryWorker(t, {
    readLimits: {
      connection: [
        { requests: 100, seconds: day },
        { rows: 6500, seconds: day },
      ],
      user: [{ rows: 9500, seconds: day }],
    },
  });

  const small = await alice(starred(1, "acme/rocket"));

  const large = await bob(
    ...Array.from({ length: 2001 }, (_, id) => starred(id + 1, `acme/r${id}`))
  );

  const status = async (token: string, name: string, args = {}) => {
    const response = await callMcp(app, token, {
      tool: { name, arguments: args },
    });

    await response.text();

    return response.status;
  };

  const summarize = async (token: string, times: number) => {
    const responses = [];

    for (let call = 0; call < times; call += 1) {
      // oxlint-disable-next-line no-await-in-loop -- The order decides who is refused.
      responses.push(await status(token, "get_library_summary"));
    }

    return responses;
  };

  // Up to 1,000 repositories cost the same, so small libraries stay unknown.
  const [first, second] = [await small.connect(), await small.connect()];
  assert.deepEqual(await summarize(first, 7), [
    ...Array.from({ length: 6 }, () => 200),
    429,
  ]);

  // Cheap lookups still fit in what is left.
  assert.equal(await status(first, "get_star", { repository: 1 }), 200);

  // The connections of one user share a second budget.
  assert.deepEqual(await summarize(second, 4), [200, 200, 200, 429]);

  // This library has three times as much to read.
  const reader = await large.connect();
  assert.deepEqual(await summarize(reader, 3), [200, 200, 429]);

  // A text search may read it twice, so it no longer fits either.
  const search = { filters: { search: "rocket" } };
  assert.equal(await status(reader, "search_stars", search), 429);
  assert.equal(await status(reader, "get_star", { repository: 1 }), 200);
});

void test("a library too large for the budget can still be read once", async (t) => {
  const { app, alice } = await startLibraryWorker(t, {
    readLimits: {
      connection: [{ rows: 500, seconds: 60 }],
      user: [{ rows: 500, seconds: 60 }],
    },
  });

  const owner = await alice(starred(1, "acme/rocket"));
  const token = await owner.connect();

  assert.deepEqual(
    [
      await callMcp(app, token, { tool }),
      await callMcp(app, token, { tool }),
    ].map(({ status }) => status),
    [200, 429]
  );
});

void test("one request cannot carry several calls", async (t) => {
  const app = await startAgentWorker(t);
  const { tokens } = await connect(app, await signInBrowser(app));
  const call = { jsonrpc: "2.0", method: "tools/call", params: tool };

  const response = await app.dispatchFetch(resource, {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${tokens.access_token}`,
      "content-type": "application/json",
      // The last revision that allowed it.
      "mcp-protocol-version": "2025-03-26",
    },
    body: JSON.stringify([
      { ...call, id: 1 },
      { ...call, id: 2 },
    ]),
  });

  const text = await response.text();
  assert.equal(response.status, 400, text);
  assert.match(text, /one message per request/iu);
});

void test("a restarted Worker still knows what was used", async (t) => {
  const readLimits: AgentLimits = {
    connection: [{ requests: 3, seconds: 60 }],
    user: [{ requests: 100, seconds: 60 }],
  };

  const app = await startAgentWorker(t, { readLimits });
  const { tokens } = await connect(app, await signInBrowser(app));
  await callTogether(app, tokens.access_token, 2);
  await setAgentOptions(app, { readLimits });

  assert.deepEqual(
    statusesOf(await callTogether(app, tokens.access_token, 3)),
    [200, 429, 429]
  );
});

void test("the web app and manual sync ignore agent budgets", async (t) => {
  const app = await startAgentWorker(t, {
    readLimits: {
      connection: [{ requests: 2, seconds: 60 }],
      user: [{ requests: 2, seconds: 60 }],
    },
  });

  const { cookie, rpc } = await signIn(app, canonical);
  const { tokens } = await connect(app, cookie);
  await callTogether(app, tokens.access_token, 1);

  const useSite = async () => {
    const { count } = await rpc.stars.sync();
    const { items } = await rpc.stars.list({});
    assert.deepEqual([count, items.length], [1, 1]);
  };

  // Using the site takes nothing from the agent.
  await useSite();
  assert.deepEqual(
    statusesOf(await callTogether(app, tokens.access_token, 2)),
    [200, 429]
  );

  // An agent without budget takes nothing from the site.
  await setTimeout(syncCooldownSeconds * 1000);
  await useSite();
  await waitOf(await callMcp(app, tokens.access_token, { tool }));
});

void test("the log counts requests without saying whose they are", async (t) => {
  const logs: string[] = [];

  const app = await startAgentWorker(t, {
    readLimits: {
      connection: [{ requests: 1, seconds: 60 }],
      user: [{ requests: 2, seconds: 3600 }],
    },
    onLog: (message) => {
      logs.push(message);
    },
  });

  const cookie = await signInBrowser(app);
  const first = await connect(app, cookie, "Private agent name");
  const second = await connect(app, cookie);
  const third = await connect(app, cookie);

  for (const { tokens } of [first, first, second, third]) {
    // oxlint-disable-next-line no-await-in-loop -- The order decides who is refused.
    const response = await callMcp(app, tokens.access_token, { tool });
    // oxlint-disable-next-line no-await-in-loop -- As above.
    await response.text();
  }

  const accepted = {
    event: "mcp_request",
    budget: "read",
    outcome: "accepted",
  };

  const throttled = { ...accepted, outcome: "throttled" };

  await eventually(() => {
    // The complete output, so nothing else can hide in it.
    assert.deepEqual(logs, [
      inspect(accepted),
      inspect({
        ...throttled,
        scope: "connection",
        unit: "requests",
        seconds: 60,
      }),
      inspect(accepted),
      inspect({
        ...throttled,
        scope: "user",
        unit: "requests",
        seconds: 3600,
      }),
    ]);
  });
});
