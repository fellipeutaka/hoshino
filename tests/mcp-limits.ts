import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { inspect } from "node:util";

import type { Miniflare, Response as WorkerResponse } from "miniflare";
import { z } from "zod";

import type { AgentLimits } from "#/config/mcp-limits.ts";

import {
  changeBatch,
  changeBatchError,
  continuationOf,
  taggedLibrary,
  previewBatch,
  tagsOn,
} from "./fixtures/agent-assignments.ts";
import { requestRename } from "./fixtures/agent-confirmations.ts";
import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import { createTag, manage, openActivity } from "./fixtures/agent-tags.ts";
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
import type { JsonObject } from "./fixtures/mcp-client.ts";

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

void test("hidden repositories cannot change when a reader gets a 429", async (t) => {
  const day = 86_400;

  const { app, alice, bob } = await startLibraryWorker(t, {
    readLimits: {
      connection: [
        { requests: 100, seconds: day },
        { rows: 30_500, seconds: day },
      ],
      user: [{ rows: 45_500, seconds: day }],
    },
  });

  const small = await alice(starred(1, "acme/rocket"));

  const large = await bob(
    starred(1, "acme/rocket"),
    ...Array.from({ length: 2000 }, (_, id) =>
      starred(id + 2, `hidden/r${id}`, { private: true, visibility: "private" })
    )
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

  // Six passes at the fixed 5,000-row reference size.
  const [first, second] = [await small.connect(), await small.connect()];
  assert.deepEqual(await summarize(first, 7), [
    ...Array.from({ length: 6 }, () => 200),
    429,
  ]);

  // Cheap lookups still fit in what is left.
  assert.equal(await status(first, "get_star", { repository: 1 }), 200);

  // The connections of one user share a second budget.
  assert.deepEqual(await summarize(second, 4), [200, 200, 200, 429]);

  // The same public library plus 2,000 inaccessible repositories.
  const reader = await large.connect();
  assert.deepEqual(
    await summarize(reader, 7),
    [200, 200, 200, 200, 200, 200, 429]
  );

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

void test("concurrent writes share the owner's budget independently of reads and other owners", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t, {
    writes: true,
    readLimits: {
      connection: [{ requests: 1, seconds: 60 }],
      user: [{ requests: 2, seconds: 60 }],
    },
    writeLimits: {
      connection: [{ unit: "requests", limit: 2, seconds: 60 }],
      user: [{ unit: "requests", limit: 3, seconds: 60 }],
    },
  });

  const owner = await alice();
  const other = await bob();
  const page = await openActivity(app);
  const first = await owner.connect(manage);
  const second = await owner.connect(manage);
  const elsewhere = await other.connect(manage);
  await resultOf(await callMcp(app, first, { tool }));
  await waitOf(await callMcp(app, first, { tool }));

  const write = async (token: string, name: string) =>
    await callMcp(app, token, {
      tool: { name: "create_tag", arguments: { name, idempotencyKey: name } },
    });

  await createTag(app, first, "First");
  await createTag(app, first, "Second");
  await waitOf(await write(first, "Blocked"));
  const third = await owner.connect(manage);
  const racing = await Promise.all([write(second, "A"), write(third, "B")]);
  assert.deepEqual(statusesOf(racing), [200, 429]);
  const accepted = racing[0].status === 200 ? "A" : "B";
  const tags = await owner.rpc.tags.list();

  assert.deepEqual(tags.map(({ name }) => name).toSorted(), [
    accepted,
    "First",
    "Second",
  ]);
  assert.equal(await page.countChanges(), 3);

  await resultOf(await callMcp(app, second, { tool }));
  await createTag(app, elsewhere, "Mine");
  const otherTags = await other.rpc.tags.list();
  assert.equal(otherTags.length, 1);
});

void test("invalid writes spend requests and fixed charges but reserve no assignments", async (t) => {
  const { app, alice } = await startLibraryWorker(t, {
    writes: true,
    writeLimits: {
      connection: [
        { unit: "newTags", limit: 1, seconds: 60 },
        { unit: "links", limit: 1, seconds: 60 },
      ],
      user: [{ unit: "requests", limit: 3, seconds: 60 }],
    },
  });

  const owner = await alice(starred(1, "org/one"));
  await owner.rpc.tags.create({ name: "Reading" });
  const reader = await owner.connect("stars:read");
  const writer = await owner.connect(manage);
  const selection = { repositories: [1], tags: ["Reading"] };

  // A refused read-only connection must leave all three writes available.
  assert.partialDeepStrictEqual(await callTool(app, reader, "create_tag"), {
    body: { error: { code: "permission_required" } },
  });
  assert.partialDeepStrictEqual(await callTool(app, writer, "create_tag"), {
    body: { error: { code: "invalid_input" } },
  });
  await waitOf(
    await callMcp(app, writer, {
      tool: {
        name: "create_tag",
        arguments: { name: "More", idempotencyKey: "new" },
      },
    })
  );

  const invalid = await changeBatchError(app, writer, "assign_tags", {
    ...selection,
    unknown: true,
  });

  assert.equal(invalid.code, "invalid_input");
  await changeBatch(app, writer, "assign_tags", selection);

  // There is still confirmation capacity, but no requests left.
  await waitOf(
    await callMcp(app, writer, {
      tool: {
        name: "delete_tag",
        arguments: { tag: "Reading", idempotencyKey: "delete" },
      },
    })
  );
});

void test("a refused batch spends no other budget and the same key works after the wait", async (t) => {
  const { app, alice } = await startLibraryWorker(t, {
    writes: true,
    writeLimits: {
      connection: [{ unit: "links", limit: 5, seconds: 2 }],
      user: [{ unit: "repositories", limit: 5, seconds: 60 }],
    },
  });

  const owner = await alice(starred(1, "org/one"), starred(2, "org/two"));
  const token = await owner.connect(manage);
  const page = await openActivity(app);
  await changeBatch(app, token, "assign_tags", {
    assignments: [
      { repository: 1, tags: ["A", "B"] },
      { repository: 2, tags: ["B"] },
    ],
    createMissingTags: true,
  });

  const selection = { repositories: [1, 2], tags: ["A", "B"] };

  const remove = async () =>
    await callMcp(app, token, {
      tool: {
        name: "unassign_tags",
        arguments: { ...selection, idempotencyKey: "remove" },
      },
    });

  const wait = await waitOf(await remove());
  assert.ok(wait <= 2);
  assert.deepEqual(await tagsOn(owner.rpc, 1), ["A", "B"]);
  assert.equal(await page.countChanges(), 1);
  // One repository still fits in both budgets.
  await changeBatch(app, token, "assign_tags", {
    repositories: [2],
    tags: ["A"],
  });

  await setTimeout(wait * 1000);

  const result = await changeBatch(
    app,
    token,
    "unassign_tags",
    selection,
    "remove"
  );

  assert.equal(result.changed, 2);
  assert.deepEqual(await tagsOn(owner.rpc, 1), []);
  assert.equal(await page.countChanges(), 3);

  const refused = await callMcp(app, token, {
    tool: {
      name: "assign_tags",
      arguments: { repositories: [1], tags: ["A"], idempotencyKey: "blocked" },
    },
  });

  assert.ok((await waitOf(refused)) > 2);
});

void test("writes count UTF-8 bytes of the whole request and reject a body that can never fit", async (t) => {
  const { app, alice } = await startLibraryWorker(t, {
    writes: true,
    writeLimits: {
      connection: [{ unit: "bytes", limit: 380, seconds: 60 }],
      user: [{ unit: "requests", limit: 5, seconds: 60 }],
    },
  });

  const owner = await alice();
  const token = await owner.connect(manage);

  const send = async (name: string, idempotencyKey: string) =>
    await callMcp(app, token, {
      tool: { name: "create_tag", arguments: { name, idempotencyKey } },
    });

  const huge = await send("界".repeat(50), "界".repeat(100));
  assert.equal(huge.status, 413);
  assert.match(await huge.text(), /bytes/u);
  const tag = "界".repeat(48);
  await createTag(app, token, tag, "wide");
  await waitOf(await send("ascii", "second"));
  const tags = await owner.rpc.tags.list();

  assert.deepEqual(
    tags.map(({ name }) => name),
    [tag]
  );
});

void test("rename and deletion requests share a budget, while status checks and unrelated writes still work", async (t) => {
  const { app, alice } = await startLibraryWorker(t, {
    writes: true,
    writeLimits: {
      connection: [{ unit: "confirmations", limit: 1, seconds: 900 }],
      user: [{ unit: "confirmations", limit: 2, seconds: 900 }],
    },
  });

  const owner = await alice();
  const token = await owner.connect(manage);
  await owner.rpc.tags.create({ name: "Draft" });

  const { confirmationId } = await requestRename(
    app,
    token,
    "Draft",
    "Published"
  );

  const remove = async (agent: string) =>
    await callMcp(app, agent, {
      tool: {
        name: "delete_tag",
        arguments: { tag: "Draft", idempotencyKey: "delete" },
      },
    });

  await waitOf(await remove(token));

  const pending = await callTool(app, token, "get_confirmation_status", {
    confirmationId,
  });

  assert.equal(pending.body.status, "pending_confirmation");
  await createTag(app, token, "New");
  const other = await resultOf(await remove(await owner.connect(manage)));
  assert.partialDeepStrictEqual(other, {
    structuredContent: { status: "pending_confirmation" },
  });
  await waitOf(await remove(await owner.connect(manage)));
});

void test("the Worker accepts 500 repositories with two tags and refuses larger work before any edits", async (t) => {
  const { app, alice } = await startLibraryWorker(t, { writes: true });
  const repositories = Array.from({ length: 500 }, (_, index) => index + 1);

  const owner = await alice(
    ...repositories.map((id) => starred(id, `org/r${id}`))
  );

  const token = await owner.connect(manage);

  const send = async (tags: string[]) =>
    await callMcp(app, token, {
      tool: {
        name: "assign_tags",
        arguments: {
          repositories,
          tags,
          createMissingTags: true,
          idempotencyKey: "apply",
        },
      },
    });

  const tooMany = await send(["A", "B", "C"]);
  assert.equal(tooMany.status, 413);
  assert.match(await tooMany.text(), /1000/u);
  const tooBig = await send(["界".repeat(44_000)]);
  assert.equal(tooBig.status, 413);
  assert.match(await tooBig.text(), /131072/u);
  assert.deepEqual(await owner.rpc.tags.list(), []);

  const rejected = await changeBatchError(app, token, "assign_tags", {
    filters: { visibility: "public" },
    tags: ["A", "B", "C"],
    createMissingTags: true,
  });

  assert.equal(rejected.code, "invalid_input");
  assert.match(rejected.message, /1000/u);
  assert.deepEqual(await owner.rpc.tags.list(), []);
  const result = await resultOf(await send(["A", "B"]));
  assert.partialDeepStrictEqual(result, {
    structuredContent: { matched: 500, changed: 500 },
  });
});

void test("previewing the same filter again costs another full batch without spending the apply budget", async (t) => {
  const { app, alice } = await startLibraryWorker(t, {
    writes: true,
    writeLimits: {
      connection: [{ unit: "previewLinks", limit: 1500, seconds: 300 }],
      user: [{ unit: "links", limit: 1000, seconds: 60 }],
    },
  });

  const owner = await alice(starred(1, "org/repo"));
  const token = await owner.connect(manage);

  const selection = {
    filters: { untagged: true },
    tags: ["A", "B"],
    createMissingTags: true,
  };

  const { preview } = await previewBatch(app, token, "assign_tags", selection);
  await waitOf(
    await callMcp(app, token, {
      tool: { name: "assign_tags", arguments: { ...selection, dryRun: true } },
    })
  );
  assert.deepEqual(await owner.rpc.tags.list(), []);
  await changeBatch(app, token, "assign_tags", { previewId: preview.id });
  assert.deepEqual(await tagsOn(owner.rpc, 1), ["A", "B"]);
});

void test("repeating previews is limited and a refused continuation leaves progress and history alone", async (t) => {
  const { app, alice } = await startLibraryWorker(t, {
    writes: true,
    writeLimits: {
      connection: [{ unit: "previews", limit: 1, seconds: 60 }],
      user: [{ unit: "links", limit: 1000, seconds: 3 }],
    },
  });

  const owner = await alice(
    ...Array.from({ length: 501 }, (_, i) => starred(i + 1, `org/r${i}`))
  );

  const page = await openActivity(app);
  const token = await owner.connect(manage);

  const send = async (args: JsonObject) =>
    await callMcp(app, token, {
      tool: { name: "assign_tags", arguments: args },
    });

  const selection = {
    filters: { untagged: true },
    tags: ["New"],
    createMissingTags: true,
  };

  const { preview } = await previewBatch(app, token, "assign_tags", selection);
  await waitOf(await send({ ...selection, dryRun: true }));
  assert.deepEqual(await owner.rpc.tags.list(), []);

  const first = await changeBatch(app, token, "assign_tags", {
    previewId: preview.id,
  });

  const next = { continuation: continuationOf(first) };
  const wait = await waitOf(await send({ ...next, idempotencyKey: "last" }));
  assert.ok(wait <= 3);
  assert.equal(await page.countChanges(), 1);
  const before = await taggedLibrary(owner.rpc);
  assert.equal(Object.values(before).filter((tags) => !tags.length).length, 1);
  await setTimeout(wait * 1000);
  const last = await changeBatch(app, token, "assign_tags", next, "last");
  assert.equal(last.changed, 1);
  assert.equal(last.progress?.completed, 501);
  assert.equal(await page.countChanges(), 2);
});

void test("creation of missing tags shares the catalog budget with create_tag", async (t) => {
  const { app, alice } = await startLibraryWorker(t, {
    writes: true,
    writeLimits: {
      connection: [{ unit: "newTags", limit: 3, seconds: 60 }],
      user: [{ unit: "requests", limit: 10, seconds: 60 }],
    },
  });

  const owner = await alice(starred(1, "org/repo"));
  const token = await owner.connect(manage);
  await createTag(app, token, "First");
  await changeBatch(app, token, "assign_tags", {
    repositories: [1],
    tags: ["Second", "Third"],
    createMissingTags: true,
  });
  await waitOf(
    await callMcp(app, token, {
      tool: {
        name: "create_tag",
        arguments: { name: "Fourth", idempotencyKey: "fourth" },
      },
    })
  );
  await changeBatch(app, token, "assign_tags", {
    repositories: [1],
    tags: ["First"],
  });
  assert.deepEqual(await tagsOn(owner.rpc, 1), ["First", "Second", "Third"]);
});

void test("one batch can record 100 distinct existing tags in Activity, but no more", async (t) => {
  const { app, alice } = await startLibraryWorker(t, { writes: true });
  const owner = await alice(starred(1, "org/repo"));
  const token = await owner.connect(manage);
  const page = await openActivity(app);

  const assignments = Array.from({ length: 5 }, (_, i) => ({
    repository: 1,
    tags: Array.from({ length: 20 }, (__, j) => `T${i}-${j}`),
  }));

  await changeBatch(app, token, "assign_tags", {
    assignments,
    createMissingTags: true,
  });
  await owner.rpc.tags.create({ name: "Extra" });

  const tooMany = await changeBatchError(app, token, "unassign_tags", {
    assignments: [...assignments, { repository: 1, tags: ["Extra"] }],
  });

  assert.equal(tooMany.code, "invalid_input");
  assert.match(tooMany.message, /100 distinct tags/u);
  assert.equal(await page.countChanges(), 1);

  const removal = await changeBatch(app, token, "unassign_tags", {
    assignments,
  });

  assert.equal(removal.changed, 1);
  assert.deepEqual(await tagsOn(owner.rpc, 1), []);
});
