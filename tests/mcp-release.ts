// What has to hold before releasing agent access in production. The
// other suites check each feature. These check the release as a whole.
import assert from "node:assert/strict";
import { test } from "node:test";
import { inspect } from "node:util";

import type { Response as WorkerResponse } from "miniflare";
import { z } from "zod";

import {
  changeBatch,
  changeBatchError,
  continuationOf,
  previewBatch,
} from "./fixtures/agent-assignments.ts";
import {
  confirmationsOf,
  requestDeletion,
  requestRename,
  statusOf as confirmationStatus,
} from "./fixtures/agent-confirmations.ts";
import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import {
  createTag,
  errorStatus,
  manage,
  openActivity,
} from "./fixtures/agent-tags.ts";
import { signIn, syncAfterCooldown } from "./fixtures/app-session.ts";
import { githubCode, secondGithub } from "./fixtures/github-oauth.ts";
import {
  approve,
  callMcp,
  canonical,
  days,
  eventually,
  passTime,
  post,
  registerClient,
  renew,
  resultOf,
  sessionOf,
  tokensOf,
} from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

const readTools = [
  "get_library_summary",
  "get_star",
  "list_filters",
  "list_tags",
  "search_stars",
];

const secret = { private: true, visibility: "private" };

function assertPrivate(response: WorkerResponse) {
  assert.match(response.headers.get("cache-control") ?? "", /\bno-store\b/u);
  assert.equal(response.headers.get("x-robots-tag"), "noindex");
}

/**
 * A library with one repository for each kind of access, each with a tag of its
 * own. Every name is unique, so finding one in an answer shows where it leaked.
 */
async function startMixedLibrary(
  ...[t, options]: Parameters<typeof startLibraryWorker>
) {
  const worker = await startLibraryWorker(t, options);

  const kept = [
    starred(1, "acme/open"),
    starred(2, "vault/plans", { ...secret, description: "Merger notes" }),
    starred(3, "corp/payroll", { private: true, visibility: "internal" }),
    starred(4, "ghost/unverified", { visibility: undefined }),
  ];

  const owner = await worker.alice(...kept, starred(5, "gone/unstarred"));

  for (const [index, name] of [
    "Reading",
    "Acquisition",
    "Salaries",
    "Rumors",
    "Regrets",
  ].entries()) {
    // oxlint-disable-next-line no-await-in-loop -- Creation order sets no ties.
    const tag = await owner.rpc.tags.create({ name });
    // oxlint-disable-next-line no-await-in-loop -- As above.
    await owner.rpc.tags.assign({ githubRepoId: index + 1, tagId: tag.id });
  }

  await owner.rpc.tags.create({ name: "Unused" });
  owner.star(...kept);
  await syncAfterCooldown(owner.rpc);

  return { ...worker, owner };
}

const privateFacts = /plans|vault|Merger/u;
const tagNames = /Reading|Acquisition|Salaries|Rumors|Regrets|Unused/u;
const neverShared = /payroll|corp|unverified|ghost|unstarred|gone/u;

void test("each permission opens exactly what it names, across every tool", async (t) => {
  const logs: string[] = [];

  const { app, owner, requests } = await startMixedLibrary(t, {
    onLog: (message) => {
      logs.push(message);
    },
  });

  const before = await owner.rpc.tags.list();
  logs.length = 0;
  requests.length = 0;

  // Everything an agent could send, whether or not it is allowed to.
  const calls: [string, JsonObject][] = [
    ["get_library_summary", {}],
    ["list_filters", {}],
    ["list_tags", {}],
    ...[1, 2, 3, 4, 5].map((repository): [string, JsonObject] => [
      "get_star",
      { repository, mode: "full" },
    ]),
    ["search_stars", { mode: "full" }],
    ["search_stars", { filters: { visibility: "private" } }],
    ["search_stars", { filters: { untagged: true } }],
    ["search_stars", { filters: { tags: ["Salaries"] } }],
    ["search_stars", { filters: { tags: ["No such tag"] } }],
    ["search_stars", { cursor: "invalid" }],
    ["create_tag", { name: "Written", idempotencyKey: "key" }],
    [
      "assign_tags",
      {
        assignments: [{ repository: 1, tags: ["Unused"] }],
        idempotencyKey: "key",
      },
    ],
    ["unassign_tags", {}],
    ["rename_tag", { tag: "Reading", name: "Changed", idempotencyKey: "key" }],
    ["delete_tag", { tag: "Reading", idempotencyKey: "key" }],
    ["get_confirmation_status", { confirmationId: "unknown" }],
  ];

  async function answersTo(scope: string) {
    const token = await owner.connect(scope);
    const listing = await callMcp(app, token);
    assertPrivate(listing);

    const { tools } = z
      .object({ tools: z.array(z.looseObject({ name: z.string() })) })
      .parse(await resultOf(listing));

    assert.deepEqual(tools.map(({ name }) => name).toSorted(), readTools);
    assert.doesNotMatch(
      JSON.stringify(tools),
      /assign_tags|create_tag|rename_tag|delete_tag|get_confirmation_status|tags:write/u
    );

    const answers = await Promise.all(
      calls.map(async ([name, args]) => {
        const response = await callMcp(app, token, {
          tool: { name, arguments: args },
        });

        assertPrivate(response);

        return { name, text: await response.text() };
      })
    );

    // The arguments above are the only names an agent can know beforehand.
    const text = answers
      .map((answer) => answer.text.replaceAll("No such tag", ""))
      .join("\n");

    return { answers, text };
  }

  for (const [scope, seesPrivate, seesTags] of [
    ["stars:read", false, false],
    ["stars:read stars:read:private", true, false],
    ["stars:read tags:read", false, true],
    ["stars:read stars:read:private tags:read", true, true],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop -- One connection after another.
    const { answers, text } = await answersTo(scope);

    assert.match(text, /acme\/open/u, scope);
    assert.doesNotMatch(text, neverShared, scope);
    assert.equal(privateFacts.test(text), seesPrivate, scope);
    assert.equal(tagNames.test(text), seesTags, scope);

    // Reading tags covers the whole catalog, but not where hidden ones are used.
    const summary = answers[0].text;
    assert.equal(/Reading/u.test(summary), seesTags, scope);
    assert.equal(/Acquisition/u.test(summary), seesTags && seesPrivate, scope);
    assert.doesNotMatch(summary, /Salaries|Rumors|Regrets|Unused/u, scope);

    const catalog = answers[2].text;
    assert.equal(/Salaries.*Unused/u.test(catalog), seesTags, scope);

    // A missing permission is named, so an agent never reads it as "none".
    assert.equal(
      text.includes("needs the stars:read:private permission"),
      !seesPrivate,
      scope
    );
    assert.equal(
      text.includes("needs the tags:read permission"),
      !seesTags,
      scope
    );

    for (const answer of answers.slice(-6)) {
      assert.doesNotMatch(answer.text, /operationId/u, answer.name);
      assert.match(answer.text, /not found|unknown tool/iu, answer.name);
    }
  }

  assert.deepEqual(await owner.rpc.tags.list(), before);
  assert.deepEqual(requests, []);

  // Everything above logged nothing but that a request was counted.
  const accepted = inspect({
    event: "mcp_request",
    budget: "read",
    outcome: "accepted",
  });

  assert.deepEqual([...new Set(logs)], [accepted]);

  const token = await owner.connect("stars:read stars:read:private");
  const db = await app.getD1Database("DB");
  await db.exec("ALTER TABLE star RENAME COLUMN full_name TO moved");
  await callMcp(app, token, {
    tool: { name: "get_star", arguments: { repository: "vault/plans" } },
  });
  await eventually(() => {
    assert.deepEqual(
      [...new Set(logs)],
      [
        accepted,
        inspect({
          event: "mcp_tool_failure",
          tool: "get_star",
          error: "Error",
        }),
      ]
    );
  });
});

void test("rolling back stops agents, keeps the web app and can be reversed", async (t) => {
  const { app, bob, release } = await startMixedLibrary(t);
  const { cookie, rpc } = await signIn(app, canonical);
  const sessionId = (await sessionOf(app, cookie)) ?? "";
  const clientId = await registerClient(app, "Laptop");
  const agent = await approve(app, clientId, cookie, "stars:read tags:read");
  const other = await bob(starred(1, "acme/open"));
  const orphan = await other.connect();

  const page = async (path: string) => {
    const response = await app.dispatchFetch(canonical + path, {
      headers: { cookie },
      redirect: "manual",
    });

    return { status: response.status, html: await response.text() };
  };

  const statusOf = async (token: string) => {
    const response = await callMcp(app, token);
    await response.text();

    return response.status;
  };

  const before = await rpc.connections.list({ sessionId });
  assert.equal(await statusOf(agent.access_token), 200);
  const [library, tags] = [await rpc.stars.list({}), await rpc.tags.list()];
  const home = await page("/");
  assert.match(home.html, /data-agent-access/u);
  const agentPolicy = await page("/privacy");
  assert.match(agentPolicy.html, /retry a renewal for 30 seconds/u);
  assert.match(agentPolicy.html, /Hourly cleanup erases the encrypted copy/u);
  assert.doesNotMatch(agentPolicy.html, /how many repositories it left/u);
  assert.match(agentPolicy.html, /href="\/settings\/connections"/u);

  await release({ mcp: false });

  // Agents find nothing, not even a request to sign in.
  assert.equal(await statusOf(agent.access_token), 404);
  const refused = await renew(app, clientId, agent.refresh_token);
  assert.equal(refused.status, 404);
  await refused.text();

  const approval = await page("/connect");
  const recovery = await page("/settings/connections");
  assert.equal(approval.status, 404);
  assert.equal(recovery.status, 200);

  // The browser session and the library go on as before.
  const site = await page("/");
  assert.equal(site.status, 200);
  assert.doesNotMatch(site.html, /data-agent-access/u);
  const policy = await page("/privacy");
  assert.equal(policy.status, 200);
  assert.match(policy.html, /href="\/settings\/connections"/u);
  assert.deepEqual(await rpc.stars.list({}), library);
  assert.deepEqual(await rpc.tags.list(), tags);
  const added = await rpc.tags.create({ name: "While off" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: added.id });
  const synced = await syncAfterCooldown(rpc);
  assert.equal(synced?.count, 4);
  const exported = await page("/api/library/export");
  assert.equal(exported.status, 200);
  assert.match(exported.html, /While off/u);

  // Deleting an account still removes its connections.
  const { cookie: leaving } = await signIn(
    app,
    canonical,
    githubCode(secondGithub)
  );

  const removed = await post(
    app,
    "/delete-account",
    { sessionId: await sessionOf(app, leaving) },
    leaving
  );

  assert.equal(removed.status, 200);

  await release({ mcp: true });

  // The same connection continues with the same permissions, without asking.
  assert.equal(await statusOf(agent.access_token), 200);
  assert.equal(await statusOf(orphan), 401);

  const renewed = await tokensOf(
    await renew(app, clientId, agent.refresh_token)
  );

  const filters = { tags: ["While off"] };

  const found = await callMcp(app, renewed.access_token, {
    tool: { name: "search_stars", arguments: { filters } },
  });

  assert.partialDeepStrictEqual(await resultOf(found), {
    structuredContent: { total: 1 },
  });

  const after = await rpc.connections.list({ sessionId });
  assert.deepEqual(
    after.map(({ lastUsedAt: _, ...connection }) => connection),
    before.map(({ lastUsedAt: _, ...connection }) => connection)
  );

  // Time counts while the feature is off, so a long pause ends connections.
  await release({ mcp: false });
  await passTime(app, days(91));
  await release({ mcp: true });
  assert.equal(await statusOf(renewed.access_token), 401);
  const late = await renew(app, clientId, renewed.refresh_token);
  assert.equal(late.status, 400);
  await late.text();
  assert.deepEqual(await rpc.connections.list({ sessionId }), []);
});

void test("switching off leaves only the owner able to inspect, revoke and undo", async (t) => {
  const logs: string[] = [];

  const { app, owner, release, requests } = await startMixedLibrary(t, {
    writes: true,
    onLog: (message) => {
      logs.push(message);
    },
  });

  const page = await openActivity(app);
  const other = await openActivity(app, githubCode(secondGithub));
  const { sessionId, rpc } = page;
  const writer = await owner.connect(manage);
  const reader = await owner.connect();
  const tags = await rpc.tags.list();
  const reading = tags.find(({ name }) => name === "Reading");
  assert.ok(reading);
  await rpc.tags.assign({ githubRepoId: 2, tagId: reading.id });
  requests.length = 0;
  logs.length = 0;
  const { confirmationId } = await requestDeletion(app, writer, reading.id);
  await confirmationsOf(page).approve(confirmationId);
  const status = await confirmationStatus(app, writer, confirmationId);
  assert.equal(status.status, "approved");
  assert.doesNotMatch(JSON.stringify(status), privateFacts);
  const changeId = status.operationId;
  assert.ok(changeId);
  const pending = await requestDeletion(app, writer, "Acquisition");

  // A stale development write switch alone cannot reopen confirmations.
  await release({ mcp: false, writes: true });
  assert.equal(
    await errorStatus(confirmationsOf(page).approve(pending.confirmationId)),
    404
  );
  const connections = await rpc.connections.list({ sessionId });
  assert.equal(connections.length, 2);

  const granted = connections.find(({ paused }) =>
    paused.includes("tags:write")
  );

  assert.ok(granted);
  assert.deepEqual(granted.permissions, []);
  await rpc.connections.revoke({ sessionId, connectionId: granted.id });
  const changes = await page.changes();
  assert.deepEqual(
    changes.map(({ id }) => id),
    [changeId]
  );

  const details = await rpc.connections.changedRepositories({
    sessionId,
    changeId,
  });

  assert.deepEqual(
    details.repositories.map(({ fullName }) => fullName).toSorted(),
    ["acme/open", "vault/plans"]
  );
  assert.deepEqual(await other.changes(), []);

  const hidden = await other.rpc.connections.changedRepositories({
    sessionId: other.sessionId,
    changeId,
  });

  assert.deepEqual(hidden.repositories, []);
  assert.equal(await errorStatus(other.undo(changeId)), 404);
  assert.equal(
    await errorStatus(
      other.rpc.connections.revoke({
        sessionId,
        connectionId: connections[0].id,
      })
    ),
    403
  );
  assert.deepEqual(await page.undo(changeId), {
    status: "undone",
    reversed: 2,
    skipped: 0,
  });
  const restored = await rpc.stars.list({ tagIds: [reading.id] });
  assert.equal(restored.total, 2);
  await release({ mcp: true, writes: true });
  const revoked = await callMcp(app, writer);
  const live = await callMcp(app, reader);
  assert.equal(revoked.status, 401);
  assert.equal(live.status, 200);
  await Promise.all([revoked.text(), live.text()]);
  assert.deepEqual(requests, []);
  assert.doesNotMatch(logs.join("\n"), privateFacts);
  assert.doesNotMatch(logs.join("\n"), tagNames);

  for (const value of [
    writer,
    reader,
    sessionId,
    changeId,
    confirmationId,
    pending.confirmationId,
  ]) {
    assert.ok(!logs.join("\n").includes(value));
  }
});

void test("scheduled cleanup drains expired work even with no traffic after rollback", async (t) => {
  const { app, alice, release } = await startLibraryWorker(t, { writes: true });

  const owner = await alice(
    ...Array.from({ length: 1001 }, (_, i) =>
      starred(i + 1, `group/project-${i}`)
    )
  );

  const writer = await owner.connect(manage);
  const page = await openActivity(app);

  const first = await changeBatch(app, writer, "assign_tags", {
    filters: { untagged: true },
    tags: ["Review", "Projects"],
    createMissingTags: true,
  });

  const next = { continuation: continuationOf(first) };
  await changeBatch(app, writer, "assign_tags", next);
  await previewBatch(app, writer, "assign_tags", next);
  await requestDeletion(app, writer, "Projects");
  assert.equal(await page.countChanges(), 2);
  await release({ mcp: false, writes: false });
  const worker = await app.getWorker();
  const db = await app.getD1Database("DB");

  // Expired data is invisible to everyone. Only storage can prove erasure.
  async function stored() {
    return await db
      .prepare(`select
      (select count(*) from agent_preview) as previews,
      (select count(*) from agent_continuation) as selections,
      (select count(*) from agent_confirmation where assigned_stars is not null) as impact,
      (select count(*) from agent_confirmation) as requests,
      (select count(*) from agent_change_assignment) as links,
      (select count(*) from agent_change) as changes,
      (select count(*) from agent_write_receipt) as receipts,
      (select count(*) from oauth_access_token) as tokens`)
      .first();
  }

  await passTime(app, 16 * 60);
  await worker.scheduled();
  assert.deepEqual(await stored(), {
    previews: 0,
    selections: 1,
    impact: 0,
    requests: 1,
    links: 2000,
    changes: 2,
    receipts: 3,
    tokens: 0,
  });
  await passTime(app, days(1));
  await worker.scheduled();
  assert.deepEqual(await stored(), {
    previews: 0,
    selections: 0,
    impact: 0,
    requests: 1,
    links: 2000,
    changes: 2,
    receipts: 3,
    tokens: 0,
  });
  await passTime(app, days(29));
  await worker.scheduled();
  assert.deepEqual(await stored(), {
    previews: 0,
    selections: 0,
    impact: 0,
    requests: 0,
    links: 1000,
    changes: 1,
    receipts: 0,
    tokens: 0,
  });
  await worker.scheduled();
  assert.deepEqual(await stored(), {
    previews: 0,
    selections: 0,
    impact: 0,
    requests: 0,
    links: 0,
    changes: 0,
    receipts: 0,
    tokens: 0,
  });
  assert.deepEqual(await page.changes(), []);

  const kept = await owner.rpc.stars.list({
    tagIds: first.createdTags.map(({ id }) => id),
  });

  assert.equal(kept.total, 1000);
  assert.equal(
    await db
      .prepare("SELECT count(change_id) AS ids FROM star_tag")
      .first("ids"),
    0
  );
});

void test("previewed batches resume exactly once across read-only and full shutdown", async (t) => {
  const { app, alice, requests, release } = await startLibraryWorker(t, {
    writes: true,
  });

  const owner = await alice(
    ...Array.from({ length: 2300 }, (_, i) =>
      starred(i + 1, `group/project-${i}`)
    )
  );

  const writer = await owner.connect(manage);
  const page = await openActivity(app);
  requests.length = 0;

  const preview = async (selection: JsonObject) => {
    const result = await previewBatch(app, writer, "assign_tags", selection);

    return { previewId: result.preview.id };
  };

  const tryWrite = async (selection: JsonObject) => {
    const response = await callMcp(app, writer, {
      tool: {
        name: "assign_tags",
        arguments: { ...selection, idempotencyKey: "paused" },
      },
    });

    assertPrivate(response);

    return { status: response.status, text: await response.text() };
  };

  async function pause(...selections: JsonObject[]) {
    await release({ mcp: true, writes: false });

    for (const response of await Promise.all(selections.map(tryWrite))) {
      assert.equal(response.status, 200);
      assert.match(response.text, /not found|unknown tool/iu);
    }

    await release({ mcp: false, writes: false });

    for (const response of await Promise.all(selections.map(tryWrite))) {
      assert.equal(response.status, 404);
    }
  }

  const resume = async () => {
    await release({ mcp: true, writes: true });
  };

  const firstPreview = await preview({
    filters: { untagged: true },
    tags: ["Review"],
    createMissingTags: true,
  });

  await pause(firstPreview);
  assert.deepEqual(await owner.rpc.tags.list(), []);
  await resume();

  const first = await changeBatch(
    app,
    writer,
    "assign_tags",
    firstPreview,
    "one"
  );

  const next = { continuation: continuationOf(first) };
  const timedOut = await preview(next);
  await pause(next, timedOut);
  assert.equal(await page.countChanges(), 1);
  await passTime(app, 6 * 60);
  await resume();
  const expired = await changeBatchError(app, writer, "assign_tags", timedOut);
  assert.equal(expired.code, "preview_not_found");
  const second = await preview(next);

  const lost = await callMcp(app, writer, {
    tool: {
      name: "assign_tags",
      arguments: { ...second, idempotencyKey: "two" },
    },
  });

  assertPrivate(lost);
  await lost.body?.cancel();
  await pause(second, next);
  assert.equal(await page.countChanges(), 2);
  await resume();
  const replay = await changeBatch(app, writer, "assign_tags", second, "two");
  assert.equal(replay.progress?.completed, 1000);

  const advance = async () =>
    await changeBatch(app, writer, "assign_tags", await preview(next));

  const third = await advance();
  const fourth = await advance();
  const fifth = await advance();
  assert.deepEqual(
    [first, replay, third, fourth, fifth].map(({ changed }) => changed),
    [500, 500, 500, 500, 300]
  );
  assert.equal(fifth.progress?.continuation, null);
  assert.equal(await page.countChanges(), 5);

  const tagged = await owner.rpc.stars.list({
    tagIds: [first.createdTags[0].id],
  });

  assert.equal(tagged.total, 2300);
  assert.deepEqual(requests, []);
});

void test("a failed history delete cannot stop token cleanup or expose expired changes", async (t) => {
  const logs: string[] = [];

  const { app, alice, release } = await startLibraryWorker(t, {
    writes: true,
    onLog: (line) => {
      logs.push(line);
    },
  });

  const owner = await alice(starred(1, "vault/plans", secret));
  const page = await openActivity(app);
  const token = await owner.connect(`${manage} stars:read:private`);

  const { operationId } = await changeBatch(app, token, "assign_tags", {
    repositories: [1],
    tags: ["Acquisition"],
    createMissingTags: true,
  });

  assert.ok(operationId);

  await release({ mcp: false, writes: false });
  await passTime(app, days(31));
  const db = await app.getD1Database("DB");
  const worker = await app.getWorker();

  // Fail the database operation after expiry. No SQL or library data should escape.
  await db
    .prepare(
      "CREATE TRIGGER fail_cleanup BEFORE DELETE ON agent_change BEGIN SELECT RAISE(ABORT,'vault/plans'); END"
    )
    .run();
  logs.length = 0;

  const remaining = async () =>
    await db
      .prepare("SELECT count(*) AS count FROM agent_change")
      .first("count");

  await worker.scheduled();
  assert.equal(
    await db
      .prepare("SELECT count(*) AS count FROM oauth_access_token")
      .first("count"),
    0
  );
  assert.equal(await remaining(), 1);
  await eventually(() => {
    assert.deepEqual(logs, ["[Agent history] Cleanup failed"]);
  });
  assert.deepEqual(await page.changes(), []);
  assert.equal(await errorStatus(page.undo(operationId)), 404);

  const hidden = await page.rpc.connections.changedRepositories({
    sessionId: page.sessionId,
    changeId: operationId,
  });

  assert.deepEqual(hidden.repositories, []);
  await db.exec("DROP TRIGGER fail_cleanup");
  await worker.scheduled();
  assert.equal(await remaining(), 0);
});

void test("deleting an account during shutdown erases all five kinds of changes and pending work", async (t) => {
  const { app, alice, release, requests } = await startLibraryWorker(t, {
    writes: true,
  });

  const owner = await alice(
    ...Array.from({ length: 501 }, (_, i) =>
      starred(i + 1, `group/project-${i}`)
    )
  );

  const { cookie, sessionId, rpc, changes } = await openActivity(app);
  const token = await owner.connect(manage);
  requests.length = 0;

  const { tag } = await createTag(app, token, "Review");

  const first = await changeBatch(app, token, "assign_tags", {
    filters: { untagged: true },
    tags: ["Review"],
  });

  await changeBatch(app, token, "unassign_tags", {
    repositories: [1],
    tags: ["Review"],
  });
  const confirmations = confirmationsOf({ rpc, sessionId });
  const rename = await requestRename(app, token, tag.id, "Later");
  await confirmations.approve(rename.confirmationId);
  await previewBatch(app, token, "assign_tags", {
    continuation: continuationOf(first),
  });
  await requestRename(app, token, tag.id, "Pending");
  const deletion = await requestDeletion(app, token, tag.id);
  await confirmations.approve(deletion.confirmationId);
  assert.deepEqual(requests, []);

  await release({ mcp: false, writes: false });
  const before = await changes();
  assert.deepEqual(before.map(({ operation }) => operation).toSorted(), [
    "assign_tags",
    "create_tag",
    "delete_tag",
    "rename_tag",
    "unassign_tags",
  ]);
  const deleted = await post(app, "/delete-account", { sessionId }, cookie);
  assert.equal(deleted.status, 200, await deleted.text());

  // Account deletion may not wait for cleanup, even with live previews.
  const db = await app.getD1Database("DB");

  const tables = [
    "agent_change",
    "agent_change_tag",
    "agent_change_assignment",
    "agent_confirmation",
    "agent_continuation",
    "agent_preview",
    "agent_write_receipt",
    "oauth_consent",
    "oauth_access_token",
    "oauth_refresh_token",
  ];

  const rows = await db.batch(
    tables.map((table) => db.prepare(`select 1 from ${table} limit 1`))
  );

  assert.deepEqual(
    rows.flatMap(({ results }) => results),
    []
  );
  await release({ mcp: true, writes: true });
  const again = await openActivity(app);
  assert.deepEqual(await again.changes(), []);
  assert.deepEqual(await again.rpc.tags.list(), []);
  const refused = await callMcp(app, token);
  assert.equal(refused.status, 401);
  await refused.text();
});
