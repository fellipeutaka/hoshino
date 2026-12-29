import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import type { Miniflare } from "miniflare";
import { z } from "zod";

import {
  changeBatch,
  changeBatchError,
  continuationOf,
  previewBatch,
  taggedLibrary,
} from "./fixtures/agent-assignments.ts";
import { starred } from "./fixtures/agent-library.ts";
import { manage, startTagWorker } from "./fixtures/agent-tags.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import {
  approve,
  callMcp,
  callTool,
  days,
  eventually,
  passTime,
  post,
  registerClient,
  renew,
  setAgentOptions,
  tokensOf,
} from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

const secret = { private: true, visibility: "private" };

/** Public repositories with IDs from 1. */
const repositories = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    starred(index + 1, `acme/repo-${index + 1}`)
  );

const idOf = (fullName: string) => Number(fullName.split("-").at(-1));

void test("2,300 untagged repositories are each tagged once, whatever changes meanwhile", async (t) => {
  const originals = repositories(2300);
  const kept = starred(9001, "other/kept-9001");
  const hidden = starred(9002, "vault/plans-9002", secret);

  const { app, connect, rpc, star, page } = await startTagWorker(
    t,
    ...originals,
    kept,
    hidden
  );

  const token = await connect(manage);
  const mine = await rpc.tags.create({ name: "Mine" });
  await rpc.tags.assign({ githubRepoId: 9001, tagId: mine.id });

  const first = await changeBatch(app, token, "assign_tags", {
    filters: { untagged: true },
    tags: ["Triage"],
    createMissingTags: true,
  });

  const [triage] = first.createdTags;
  assert.equal(triage.name, "Triage");
  assert.partialDeepStrictEqual(first, {
    matched: 500,
    changed: 500,
    unchanged: 0,
    progress: { total: 2300, completed: 500, remaining: 1800 },
  });

  const continuation = continuationOf(first);
  const next = { continuation };

  // The live selection changes in every direction: one more match, one match
  // less, a handled repository that matches again and a new star.
  const library = await taggedLibrary(rpc);
  const names = Object.keys(library).filter((name) => name.startsWith("acme"));
  const handled = names.find((name) => library[name].length);
  const waiting = names.find((name) => !library[name].length);
  assert.ok(handled && waiting);

  await rpc.tags.unassign({ githubRepoId: 9001, tagId: mine.id });
  await rpc.tags.assign({ githubRepoId: idOf(waiting), tagId: mine.id });
  await rpc.tags.unassign({ githubRepoId: idOf(handled), tagId: triage.id });
  star(...originals, kept, hidden, starred(9003, "other/new-9003"));
  await syncAfterCooldown(rpc);

  // The answer to the second batch is lost and the Worker is replaced.
  const key = randomUUID();

  const lost = await callMcp(app, token, {
    tool: {
      name: "assign_tags",
      arguments: { ...next, idempotencyKey: key },
    },
  });

  await lost.body?.cancel();
  await setAgentOptions(app, { writes: true });

  const second = await changeBatch(app, token, "assign_tags", next, key);
  assert.partialDeepStrictEqual(second, {
    matched: 500,
    changed: 500,
    createdTags: [],
    progress: { completed: 1000, remaining: 1300, continuation },
  });

  // Two copies of the third arrive together.
  const copy = randomUUID();

  const [third, same] = await Promise.all(
    [copy, copy].map(
      async (sameKey) =>
        await changeBatch(app, token, "assign_tags", next, sameKey)
    )
  );

  assert.deepEqual(third, same);
  assert.partialDeepStrictEqual(third, {
    matched: 500,
    progress: { completed: 1500, remaining: 800 },
  });

  const fourth = await changeBatch(app, token, "assign_tags", next);
  const fifth = await changeBatch(app, token, "assign_tags", next);

  assert.partialDeepStrictEqual(fifth, {
    matched: 300,
    changed: 300,
    progress: {
      total: 2300,
      completed: 2300,
      remaining: 0,
      continuation: null,
    },
  });

  const expected = {
    ...Object.fromEntries(names.map((name) => [name, ["Triage"]])),
    [waiting]: ["Mine", "Triage"],
    [handled]: [],
    "other/kept-9001": [],
    "vault/plans-9002": [],
    "other/new-9003": [],
  };

  assert.deepEqual(await taggedLibrary(rpc), expected);

  // One entry per batch, each with its own undo.
  const changes = await page.changes();
  assert.deepEqual(
    changes.map(({ id, repositories: { count } }) => [id, count]),
    [
      [fifth.operationId, 300],
      [fourth.operationId, 500],
      [third.operationId, 500],
      [second.operationId, 500],
      [first.operationId, 500],
    ]
  );

  assert.ok(third.operationId);
  assert.deepEqual(await page.undo(third.operationId), {
    status: "undone",
    reversed: 500,
    skipped: 0,
  });

  const afterUndo = Object.values(await taggedLibrary(rpc));
  assert.equal(
    afterUndo.filter((tags) => tags.includes("Triage")).length,
    1799
  );

  // Nothing is left to continue, and undoing does not reopen it.
  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "assign_tags", next),
    { matched: 0, operationId: null, progress: { completed: 2300 } }
  );
});

const untagged = { filters: { untagged: true }, tags: ["Triage"] };

/** Repositories the first batch left for later ones. */
async function waitingIn(rpc: Parameters<typeof taggedLibrary>[0]) {
  const library = await taggedLibrary(rpc);

  return Object.keys(library).filter((name) => !library[name].length);
}

async function countWaiting(rpc: Parameters<typeof taggedLibrary>[0]) {
  const waiting = await waitingIn(rpc);

  return waiting.length;
}

void test("a batch with inaccessible targets stays blocked until every target returns", async (t) => {
  const originals = repositories(1100);

  const { app, connect, rpc, star, page } = await startTagWorker(
    t,
    ...originals
  );

  const token = await connect(manage);
  await rpc.tags.create({ name: "Triage" });
  const first = await changeBatch(app, token, "assign_tags", untagged);
  const next = { continuation: continuationOf(first) };

  // One is unstarred and one becomes private. A new star could fill the gap.
  const waiting = await waitingIn(rpc);
  const second = new Set(waiting.map(idOf).toSorted((a, b) => a - b));
  const [unstarred, concealed] = second;

  star(
    ...originals
      .filter(({ repo }) => repo.id !== unstarred)
      .map((original) =>
        original.repo.id === concealed
          ? starred(concealed, `acme/repo-${concealed}`, secret)
          : original
      ),
    starred(9001, "other/new-9001")
  );
  await syncAfterCooldown(rpc);

  const key = randomUUID();
  const refused = await changeBatchError(app, token, "assign_tags", next, key);
  const { message, ...facts } = refused;

  // No protected IDs, counts or reasons.
  assert.deepEqual(facts, { code: "unavailable_repositories" });
  assert.doesNotMatch(message, /repo-|private|internal/u);
  assert.equal(await page.countChanges(), 1);
  assert.equal(await countWaiting(rpc), 600);

  // Refused again, not skipped, however often the agent asks.
  assert.deepEqual(
    await changeBatchError(app, token, "assign_tags", next),
    refused
  );

  // Returning just one target cannot unblock the batch.
  star(
    ...originals.map((original) =>
      original.repo.id === concealed
        ? starred(concealed, `acme/repo-${concealed}`, secret)
        : original
    ),
    starred(9001, "other/new-9001")
  );
  await syncAfterCooldown(rpc);

  assert.deepEqual(
    await changeBatchError(app, token, "assign_tags", next, key),
    refused
  );
  assert.equal(await page.countChanges(), 1);

  star(...originals, starred(9001, "other/new-9001"));
  await syncAfterCooldown(rpc);

  // The refusals left the key free and preserved the entire batch.
  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "assign_tags", next, key),
    {
      matched: 500,
      changed: 500,
      progress: { total: 1100, completed: 1000, remaining: 100 },
    }
  );
  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "assign_tags", next),
    {
      matched: 100,
      progress: {
        completed: 1100,
        remaining: 0,
        continuation: null,
      },
    }
  );

  const left = await waitingIn(rpc);
  assert.deepEqual(left, ["other/new-9001"]);
});

void test("losing private access stops a batch that needs it", async (t) => {
  const { app, rpc, page } = await startTagWorker(
    t,
    ...Array.from({ length: 501 }, (_, index) =>
      starred(index + 1, `vault/plans-${index + 1}`, secret)
    )
  );

  const clientId = await registerClient(app);
  const all = `${manage} stars:read:private`;
  const before = await approve(app, clientId, page.cookie, all);
  await rpc.tags.create({ name: "Triage" });

  const first = await changeBatch(
    app,
    before.access_token,
    "assign_tags",
    untagged
  );

  const next = { continuation: continuationOf(first) };
  const narrower = await approve(app, clientId, page.cookie, manage);

  const { code, unavailable } = await changeBatchError(
    app,
    narrower.access_token,
    "assign_tags",
    next
  );

  assert.equal(code, "unavailable_repositories");
  assert.equal(unavailable, undefined);

  const restored = await approve(app, clientId, page.cookie, all);
  assert.partialDeepStrictEqual(
    await changeBatch(app, restored.access_token, "assign_tags", next),
    { matched: 1, changed: 1, progress: { continuation: null } }
  );
});

void test("calls that arrive together take one batch each", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    ...repositories(2300)
  );

  const token = await connect(manage);
  await rpc.tags.create({ name: "Triage" });
  const first = await changeBatch(app, token, "assign_tags", untagged);
  const next = { continuation: continuationOf(first) };

  // One more than there are batches, each with its own key.
  const results = await Promise.all(
    Array.from(
      { length: 5 },
      async () => await changeBatch(app, token, "assign_tags", next)
    )
  );

  assert.deepEqual(
    results.map(({ changed }) => changed).toSorted((a, b) => a - b),
    [0, 300, 500, 500, 500]
  );
  assert.deepEqual(await waitingIn(rpc), []);
  assert.equal(await page.countChanges(), 5);
});

void test("later batches use the tags of the first and never create them again", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    ...repositories(1001)
  );

  const token = await connect(manage);

  const start = async (...tags: string[]) =>
    await changeBatch(app, token, "assign_tags", {
      filters: { visibility: "public" },
      tags,
      createMissingTags: true,
    });

  const first = await start("Triage", "triage", "Later");
  assert.deepEqual(
    first.createdTags.map(({ name }) => name),
    ["Triage", "Later"]
  );

  // Renamed, and its old name taken by another tag.
  await rpc.tags.rename({ tagId: first.createdTags[0].id, name: "Sorted" });
  await rpc.tags.create({ name: "Triage" });

  const next = { continuation: continuationOf(first) };
  const second = await changeBatch(app, token, "assign_tags", next);
  assert.partialDeepStrictEqual(second, { changed: 500, createdTags: [] });

  const library = Object.values(await taggedLibrary(rpc));
  assert.equal(library.filter((tags) => tags.length === 2).length, 1000);
  assert.ok(library.every((tags) => !tags.includes("Triage")));

  await rpc.tags.delete({ tagId: first.createdTags[1].id });
  const refused = await changeBatchError(app, token, "assign_tags", next);
  assert.equal(refused.code, "tag_not_found");
  assert.deepEqual(refused.unknownTags, ["Later"]);

  // Undoing the only batch so far also deletes the tag it created.
  const other = await start("Fresh");
  assert.ok(other.operationId);
  await page.undo(other.operationId);

  const { code } = await changeBatchError(app, token, "assign_tags", {
    continuation: continuationOf(other),
  });

  assert.equal(code, "tag_not_found");

  const tags = await rpc.tags.list();
  assert.deepEqual(
    tags.map(({ name }) => name),
    ["Sorted", "Triage"]
  );
});

void test("removing tags continues although the selection was made by tag", async (t) => {
  const { app, connect, rpc } = await startTagWorker(t, ...repositories(501));
  const token = await connect(manage);

  const everything = {
    filters: { visibility: "public" },
    tags: ["Old"],
    createMissingTags: true,
  };

  const added = await changeBatch(app, token, "assign_tags", everything);
  await changeBatch(app, token, "assign_tags", {
    continuation: continuationOf(added),
  });

  const removed = await changeBatch(app, token, "unassign_tags", {
    filters: { tags: ["Old"] },
    tags: ["Old"],
  });

  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "unassign_tags", {
      continuation: continuationOf(removed),
    }),
    { matched: 1, changed: 1, progress: { completed: 501, remaining: 0 } }
  );
  assert.equal(await countWaiting(rpc), 501);
});

/**
 * Whether each stored continuation still has its repositories. Erased data
 * cannot be seen from outside.
 */
const storedSelections = async (app: Miniflare) => {
  const db = await app.getD1Database("DB");

  const { results } = await db
    .prepare(
      "SELECT selection IS NOT NULL AS saved FROM agent_continuation ORDER BY saved"
    )
    .all();

  return results;
};

void test("a continuation belongs to one connection and tool and ends with it", async (t) => {
  const { app, bob, connect, rpc, page } = await startTagWorker(
    t,
    ...repositories(501)
  );

  const clientId = await registerClient(app);

  const { access_token: token } = await approve(
    app,
    clientId,
    page.cookie,
    manage
  );

  await rpc.tags.create({ name: "Triage" });
  const first = await changeBatch(app, token, "assign_tags", untagged);
  const continuation = continuationOf(first);
  const next = { continuation };

  const search = await callTool(app, token, "search_stars");
  const cursor = z.string().min(1).parse(search.body.nextCursor);

  const stranger = await bob(starred(1, "acme/repo-1"));

  const [initiator] = await page.rpc.connections.list({
    sessionId: page.sessionId,
  });

  const missing = await changeBatchError(app, token, "assign_tags", {
    continuation: randomUUID(),
  });

  assert.equal(missing.code, "invalid_continuation");

  const misuses: [
    string,
    string,
    "assign_tags" | "unassign_tags",
    JsonObject,
  ][] = [
    ["another client", await connect(manage), "assign_tags", next],
    ["another owner", await stranger.connect(manage), "assign_tags", next],
    ["the other tool", token, "unassign_tags", next],
    ["a search cursor", token, "assign_tags", { continuation: cursor }],
  ];

  for (const [name, credential, tool, selection] of misuses) {
    // oxlint-disable-next-line no-await-in-loop
    const error = await changeBatchError(app, credential, tool, selection);

    assert.deepEqual(error, missing, name);
  }

  const asCursor = await callTool(app, token, "search_stars", {
    cursor: continuation,
  });

  assert.partialDeepStrictEqual(asCursor.body, {
    error: { code: "invalid_cursor" },
  });

  // Revoking erases it, and connecting the same client again does not help.
  assert.deepEqual(await storedSelections(app), [{ saved: 1 }]);
  await page.rpc.connections.revoke({
    sessionId: page.sessionId,
    connectionId: initiator.id,
  });
  assert.deepEqual(await storedSelections(app), []);

  const revoked = await callMcp(app, token);
  await revoked.text();
  assert.equal(revoked.status, 401);

  const again = await approve(app, clientId, page.cookie, manage);
  assert.deepEqual(
    await changeBatchError(app, again.access_token, "assign_tags", next),
    missing
  );
  assert.equal(await countWaiting(rpc), 1);
});

void test("a continuation lasts 24 hours and is erased after use, expiry or account deletion", async (t) => {
  const { app, rpc, page } = await startTagWorker(t, ...repositories(501));
  const clientId = await registerClient(app);
  let tokens = await approve(app, clientId, page.cookie, manage);
  await rpc.tags.create({ name: "Triage" });
  await rpc.tags.create({ name: "Other" });

  const start = async (...tags: string[]) =>
    await changeBatch(app, tokens.access_token, "assign_tags", {
      filters: { visibility: "public" },
      tags,
    });

  const proceed = (continuation: string) =>
    [app, tokens.access_token, "assign_tags", { continuation }] as const;

  const before = Date.now();
  const first = await start("Triage");
  const abandoned = await start("Other");
  const expiry = Date.parse(first.progress?.expiresAt ?? "") - before;
  assert.ok(expiry >= days(1) * 1000 && expiry < days(1) * 1000 + 60_000);

  await passTime(app, days(1) - 60);
  tokens = await tokensOf(await renew(app, clientId, tokens.refresh_token));

  const late = await changeBatchError(app, tokens.access_token, "assign_tags", {
    continuation: continuationOf(first),
    dryRun: true,
  });

  assert.equal(late.code, "invalid_continuation");
  assert.match(late.message, /five minutes/u);

  const last = await changeBatch(...proceed(continuationOf(first)));
  assert.equal(last.progress?.remaining, 0);

  // Only the unfinished one still needs its repositories.
  assert.deepEqual(await storedSelections(app), [{ saved: 0 }, { saved: 1 }]);

  await passTime(app, 61);

  for (const { progress } of [first, abandoned]) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await changeBatchError(
      ...proceed(progress?.continuation ?? "")
    );

    assert.equal(code, "invalid_continuation");
  }

  // A new Worker instance cleans up when someone opens Activity.
  await setAgentOptions(app, { writes: true });
  await page.changes();
  await eventually(async () => {
    assert.deepEqual(await storedSelections(app), []);
  });

  await start("Other");
  assert.deepEqual(await storedSelections(app), [{ saved: 1 }]);

  const { cookie, sessionId } = page;
  const deleted = await post(app, "/delete-account", { sessionId }, cookie);
  assert.equal(deleted.status, 200, await deleted.text());
  assert.deepEqual(await storedSelections(app), []);
});

void test("a continuation takes nothing that would change its selection", async (t) => {
  const { app, connect, rpc } = await startTagWorker(
    t,
    starred(1, "acme/rocket")
  );

  await rpc.tags.create({ name: "Triage" });
  const token = await connect(manage);
  const continuation = randomUUID();

  const refused: JsonObject[] = [
    { continuation, tags: ["Triage"] },
    { continuation, filters: { untagged: true } },
    { continuation, repositories: [1] },
    { continuation, createMissingTags: false },
    { continuation: "" },
    { continuation, skipUnavailable: true },
  ];

  for (const selection of refused) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await changeBatchError(
      app,
      token,
      "assign_tags",
      selection
    );

    assert.equal(code, "invalid_input", JSON.stringify(selection));
  }

  // A selection that fits one call has nothing to continue.
  const { progress } = await changeBatch(app, token, "assign_tags", untagged);
  assert.equal(progress, undefined);
});

void test("a large filter preview checks even the last match and starts progress only on apply", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    ...repositories(502)
  );

  const token = await connect(manage);
  const mine = await rpc.tags.create({ name: "Mine" });
  const request = { ...untagged, createMissingTags: true };
  await rpc.tags.assign({ githubRepoId: 502, tagId: mine.id });

  const before = await previewBatch(app, token, "assign_tags", request);
  assert.equal(before.matched, 500);
  assert.deepEqual(before.preview.newTags, ["Triage"]);
  assert.equal(before.progress, undefined);
  assert.deepEqual(await storedSelections(app), []);

  // Only the last batch differs. The first 500 and the total are identical.
  await rpc.tags.unassign({ githubRepoId: 502, tagId: mine.id });
  await rpc.tags.assign({ githubRepoId: 501, tagId: mine.id });

  const refused = await changeBatchError(app, token, "assign_tags", {
    previewId: before.preview.id,
  });

  assert.equal(refused.code, "preview_outdated");
  assert.equal(await page.countChanges(), 0);
  assert.deepEqual(await rpc.tags.list(), [mine]);
  assert.deepEqual(await storedSelections(app), []);

  const { preview } = await previewBatch(app, token, "assign_tags", request);
  const apply = { previewId: preview.id };
  const key = randomUUID();
  const first = await changeBatch(app, token, "assign_tags", apply, key);
  assert.partialDeepStrictEqual(first, {
    matched: 500,
    changed: 500,
    progress: { total: 501, completed: 500, remaining: 1 },
  });
  assert.deepEqual(
    await changeBatch(app, token, "assign_tags", apply, key),
    first
  );
  assert.deepEqual(await storedSelections(app), [{ saved: 1 }]);

  const last = await changeBatch(app, token, "assign_tags", {
    continuation: continuationOf(first),
  });

  assert.equal(last.changed, 1);
  const library = await taggedLibrary(rpc);
  assert.deepEqual(library["acme/repo-501"], ["Mine"]);
  assert.deepEqual(library["acme/repo-502"], ["Triage"]);
  assert.equal(await page.countChanges(), 2);
});

void test("continuation previews bind exact links and advance a position only once", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    ...repositories(1001)
  );

  const token = await connect(manage);
  const triage = await rpc.tags.create({ name: "Triage" });
  const first = await changeBatch(app, token, "assign_tags", untagged);
  const next = { continuation: continuationOf(first) };

  const previewNext = async () =>
    await previewBatch(app, token, "assign_tags", next);

  // The count remains 499 but a different repository would receive the tag.
  await rpc.tags.assign({ githubRepoId: 501, tagId: triage.id });
  const before = await previewNext();
  assert.equal(before.changed, 499);
  await rpc.tags.unassign({ githubRepoId: 501, tagId: triage.id });
  await rpc.tags.assign({ githubRepoId: 502, tagId: triage.id });

  const outdated = await changeBatchError(app, token, "assign_tags", {
    previewId: before.preview.id,
  });

  assert.equal(outdated.code, "preview_outdated");

  const renamed = await previewNext();
  await rpc.tags.rename({ tagId: triage.id, name: "Sorted" });

  const drift = await changeBatchError(app, token, "assign_tags", {
    previewId: renamed.preview.id,
  });

  assert.equal(drift.code, "preview_outdated");

  const second = await previewNext();
  const competing = await previewNext();
  assert.equal(await page.countChanges(), 1);
  assert.equal(await countWaiting(rpc), 500);
  const apply = { previewId: second.preview.id };
  const key = randomUUID();
  const result = await changeBatch(app, token, "assign_tags", apply, key);
  assert.partialDeepStrictEqual(result, {
    matched: 500,
    changed: 499,
    unchanged: 1,
    progress: { completed: 1000, remaining: 1 },
  });
  assert.deepEqual(
    await changeBatch(app, token, "assign_tags", apply, key),
    result
  );
  const used = await changeBatchError(app, token, "assign_tags", apply);
  assert.equal(used.code, "preview_not_found");

  const stale = await changeBatchError(app, token, "assign_tags", {
    previewId: competing.preview.id,
  });

  assert.equal(stale.code, "preview_outdated");
  assert.equal(await countWaiting(rpc), 1);
  const last = await previewNext();
  assert.equal(last.matched, 1);

  const done = await changeBatch(app, token, "assign_tags", {
    previewId: last.preview.id,
  });

  assert.partialDeepStrictEqual(done, {
    changed: 1,
    progress: { completed: 1001, continuation: null },
  });
  assert.equal(await page.countChanges(), 3);
  assert.equal(await countWaiting(rpc), 0);
});

void test("a preview cannot advance a continuation that moved without changing any links", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    ...repositories(1001)
  );

  const token = await connect(manage);
  await rpc.tags.create({ name: "Triage" });
  const first = await changeBatch(app, token, "unassign_tags", untagged);
  const next = { continuation: continuationOf(first) };
  const { preview } = await previewBatch(app, token, "unassign_tags", next);
  const second = await changeBatch(app, token, "unassign_tags", next);
  assert.partialDeepStrictEqual(second, {
    changed: 0,
    progress: { remaining: 1 },
  });

  const stale = await changeBatchError(app, token, "unassign_tags", {
    previewId: preview.id,
  });

  assert.equal(stale.code, "preview_outdated");
  const last = await changeBatch(app, token, "unassign_tags", next);
  assert.partialDeepStrictEqual(last, {
    matched: 1,
    progress: { remaining: 0 },
  });
  assert.equal(await page.countChanges(), 0);
});

void test("a narrower grant cannot replay private changes or no-ops, even with the original token", async (t) => {
  const { app, rpc, page } = await startTagWorker(
    t,
    starred(1, "vault/plans", secret),
    starred(2, "acme/public")
  );

  const clientId = await registerClient(app);
  const all = `${manage} stars:read:private`;
  const wide = await approve(app, clientId, page.cookie, all);
  const tag = await rpc.tags.create({ name: "Triage" });
  const request = { repositories: [1], tags: ["Triage"] };
  const visible = { ...request, repositories: [2] };
  const key = randomUUID();
  const noop = randomUUID();
  const publicKey = randomUUID();

  const first = await changeBatch(
    app,
    wide.access_token,
    "assign_tags",
    request,
    key
  );

  const unchanged = await changeBatch(
    app,
    wide.access_token,
    "assign_tags",
    request,
    noop
  );

  const allowed = await changeBatch(
    app,
    wide.access_token,
    "assign_tags",
    visible,
    publicKey
  );

  await rpc.tags.unassign({ githubRepoId: 1, tagId: tag.id });
  const narrow = await approve(app, clientId, page.cookie, manage);

  const blocked = await changeBatchError(
    app,
    wide.access_token,
    "assign_tags",
    request,
    key
  );

  assert.deepEqual(Object.keys(blocked).toSorted(), ["code", "message"]);
  assert.equal(blocked.code, "permission_required");
  assert.deepEqual(
    await changeBatchError(
      app,
      narrow.access_token,
      "assign_tags",
      request,
      noop
    ),
    blocked
  );
  assert.deepEqual(
    await changeBatch(
      app,
      narrow.access_token,
      "assign_tags",
      visible,
      publicKey
    ),
    allowed
  );
  await approve(app, clientId, page.cookie, all);
  assert.deepEqual(
    await changeBatch(app, wide.access_token, "assign_tags", request, key),
    first
  );
  assert.deepEqual(
    await changeBatch(app, wide.access_token, "assign_tags", request, noop),
    unchanged
  );
  assert.deepEqual(await taggedLibrary(rpc), {
    "vault/plans": [],
    "acme/public": ["Triage"],
  });
  assert.equal(await page.countChanges(), 2);
});

void test("private matches in earlier batches protect progress, even after completion", async (t) => {
  const { app, rpc, page } = await startTagWorker(
    t,
    starred(1, "vault/plans", secret),
    ...repositories(501).slice(1)
  );

  const client = await registerClient(app);

  const wide = async () =>
    await approve(app, client, page.cookie, `${manage} stars:read:private`);

  const narrow = async () => await approve(app, client, page.cookie, manage);
  await rpc.tags.create({ name: "Triage" });
  const token = await wide();

  const first = await changeBatch(
    app,
    token.access_token,
    "assign_tags",
    untagged
  );

  const next = { continuation: continuationOf(first) };

  const pending = await previewBatch(
    app,
    token.access_token,
    "assign_tags",
    next
  );

  const restricted = await narrow();

  const denied = async (selection: JsonObject) => {
    const { code } = await changeBatchError(
      app,
      restricted.access_token,
      "assign_tags",
      selection
    );

    return code;
  };

  assert.equal(await denied(next), "unavailable_repositories");
  assert.equal(
    await denied({ ...next, dryRun: true }),
    "unavailable_repositories"
  );
  assert.equal(
    await denied({ previewId: pending.preview.id }),
    "preview_outdated"
  );
  const restored = await wide();

  const last = await changeBatch(
    app,
    restored.access_token,
    "assign_tags",
    next
  );

  assert.equal(last.progress?.remaining, 0);
  await narrow();
  assert.equal(await denied(next), "unavailable_repositories");
});
