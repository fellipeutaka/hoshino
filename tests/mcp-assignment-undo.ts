import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";

import { applyTags, changeTags, tagsOn } from "./fixtures/agent-assignments.ts";
import { starred } from "./fixtures/agent-library.ts";
import { createTag, manage, startTagWorker } from "./fixtures/agent-tags.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";

/** A library with one repository and two tags, and an agent that manages them. */
async function start(t: TestContext) {
  const context = await startTagWorker(t, starred(1, "acme/rocket"));
  const { app, connect, rpc } = context;
  const token = await connect(manage);
  const reading = await rpc.tags.create({ name: "Reading" });
  const later = await rpc.tags.create({ name: "Later" });

  return {
    ...context,
    token,
    reading,
    later,
    /** Change tags on the web. */
    web: {
      assign: async ({ id }: { id: string }) => {
        await rpc.tags.assign({ githubRepoId: 1, tagId: id });
      },
      unassign: async ({ id }: { id: string }) => {
        await rpc.tags.unassign({ githubRepoId: 1, tagId: id });
      },
    },
    assign: async (tags: string[], by = token) =>
      await applyTags(app, by, "assign_tags", 1, tags),
    unassign: async (tags: string[], by = token) =>
      await applyTags(app, by, "unassign_tags", 1, tags),
  };
}

const undone = (reversed: number, skipped = 0) => ({
  status: "undone",
  reversed,
  skipped,
});

const conflict = (skipped: number) => ({
  status: "conflict",
  reason: "edited",
  skipped,
});

void test("the owner sees and undoes what an agent did to a repository", async (t) => {
  const { rpc, page, web, assign, unassign, reading, later } = await start(t);
  await web.assign(later);

  // "Later" was there already, so it is not part of the change.
  const added = await assign(["Reading", "Later"]);
  const removed = await unassign(["Later"]);

  const described = await page.changes();
  assert.deepEqual(
    described.map(({ id, operation, tags, repositories }) => ({
      id,
      operation,
      tags,
      repositories,
    })),
    [
      {
        id: removed,
        operation: "unassign_tags",
        tags: [later],
        repositories: { count: 1, example: "acme/rocket" },
      },
      {
        id: added,
        operation: "assign_tags",
        tags: [reading],
        repositories: { count: 1, example: "acme/rocket" },
      },
    ]
  );

  assert.deepEqual(await page.undo(added), undone(1));
  assert.deepEqual(await tagsOn(rpc, 1), []);
  assert.deepEqual(await page.undo(removed), undone(1));
  assert.deepEqual(await tagsOn(rpc, 1), ["Later"]);

  // Asking again, as another tab could, changes nothing the owner did since.
  await web.assign(reading);
  await web.unassign(later);
  assert.deepEqual(await page.undo(added), undone(1));
  assert.deepEqual(await page.undo(removed), undone(1));
  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);

  const changes = await page.changes();
  assert.ok(changes.every(({ undoneAt }) => undoneAt));
});

void test("undo keeps a tag that was removed and added again", async (t) => {
  const { connect, rpc, page, web, assign, unassign, reading } = await start(t);

  const onWeb = await assign(["Reading"]);
  await web.unassign(reading);
  await web.assign(reading);
  assert.deepEqual(await page.undo(onWeb), conflict(1));

  await web.unassign(reading);
  const byAgent = await assign(["Reading"]);
  const other = await connect(manage);
  await unassign(["Reading"], other);
  await assign(["Reading"], other);
  assert.deepEqual(await page.undo(byAgent), conflict(1));

  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);
});

void test("undo does not bring back a tag that was added and removed again", async (t) => {
  const { connect, rpc, page, web, assign, unassign, reading } = await start(t);

  await web.assign(reading);
  const onWeb = await unassign(["Reading"]);
  await web.assign(reading);
  await web.unassign(reading);
  assert.deepEqual(await page.undo(onWeb), conflict(1));

  await web.assign(reading);
  const byAgent = await unassign(["Reading"]);
  const other = await connect(manage);
  await assign(["Reading"], other);
  await unassign(["Reading"], other);
  assert.deepEqual(await page.undo(byAgent), conflict(1));

  assert.deepEqual(await tagsOn(rpc, 1), []);
});

void test("undo reverses what it can and counts the rest", async (t) => {
  const { rpc, page, web, assign, reading } = await start(t);
  const added = await assign(["Reading", "Later"]);
  await web.unassign(reading);

  assert.deepEqual(await page.undo(added), undone(1, 1));
  assert.deepEqual(await tagsOn(rpc, 1), []);

  const [change] = await page.changes();
  assert.ok(change.undoneAt);
  assert.partialDeepStrictEqual(change, { reversed: 1, skipped: 1 });
});

void test("changes undone from newest to oldest all reverse", async (t) => {
  const { rpc, page, web, assign, unassign, reading } = await start(t);
  await web.assign(reading);

  const changes = [
    await unassign(["Reading"]),
    await assign(["Reading"]),
    await unassign(["Reading"]),
  ];

  // Out of order, a change that later ones build on has nothing to reverse.
  assert.deepEqual(await page.undo(changes[1]), conflict(1));

  for (const id of changes.toReversed()) {
    // oxlint-disable-next-line no-await-in-loop
    assert.deepEqual(await page.undo(id), undone(1));
  }

  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);

  // Asking for one of them again changes nothing.
  assert.deepEqual(await page.undo(changes[1]), undone(1));
  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);
});

void test("undo restores the link without its expired change ID", async (t) => {
  const { app, page, assign, unassign, rpc } = await start(t);
  const added = await assign(["Reading"]);
  const removed = await unassign(["Reading"]);
  const db = await app.getD1Database("DB");
  await db
    .prepare("UPDATE agent_change SET created_at = 0 WHERE id = ?")
    .bind(added)
    .run();

  assert.deepEqual(await page.undo(removed), undone(1));
  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);
  assert.equal(
    await db.prepare("SELECT change_id FROM star_tag").first("change_id"),
    null
  );
});

void test("a deleted tag cannot come back through an assignment", async (t) => {
  const { rpc, page, web, assign, unassign, reading, later } = await start(t);
  await web.assign(later);
  const added = await assign(["Reading"]);
  const removed = await unassign(["Later"]);

  await rpc.tags.delete({ tagId: reading.id });
  await rpc.tags.delete({ tagId: later.id });
  const recreated = await rpc.tags.create({ name: "Later" });

  assert.deepEqual(await page.undo(added), conflict(1));
  assert.deepEqual(await page.undo(removed), conflict(1));
  assert.deepEqual(await tagsOn(rpc, 1), []);
  assert.deepEqual(await rpc.tags.list(), [recreated]);
});

void test("undo works after renames, disconnecting and unstarring", async (t) => {
  const { rpc, star, page, web, assign, unassign, reading, later } =
    await start(t);

  await web.assign(later);
  const added = await assign(["Reading"]);
  const removed = await unassign(["Later"]);
  await rpc.tags.rename({ tagId: reading.id, name: "Books" });
  await rpc.tags.rename({ tagId: later.id, name: "Someday" });

  const { sessionId } = page;
  const [{ id }] = await page.rpc.connections.list({ sessionId });
  await page.rpc.connections.revoke({ sessionId, connectionId: id });

  star(starred(2, "acme/lander"));
  await syncAfterCooldown(rpc);
  assert.deepEqual(await page.undo(added), undone(1));
  assert.deepEqual(await page.undo(removed), undone(1));

  // Undo changed the tags, not whether the repository is in the library.
  const { items } = await rpc.stars.list({});
  assert.deepEqual(
    items.map(({ githubRepoId }) => githubRepoId),
    [2]
  );
  star(starred(1, "acme/rocket"));
  await syncAfterCooldown(rpc);
  assert.deepEqual(await tagsOn(rpc, 1), ["Someday"]);
});

void test("a new tag can be undone once its assignments are", async (t) => {
  const { app, rpc, page, token, assign } = await start(t);
  const { tag, operationId } = await createTag(app, token, "Fresh");
  const added = await assign([tag.id]);

  assert.deepEqual(await page.undo(operationId), {
    status: "conflict",
    reason: "in_use",
    repositories: 1,
  });

  assert.deepEqual(await page.undo(added), undone(1));
  assert.deepEqual(await page.undo(operationId), undone(0));
  const tags = await rpc.tags.list();
  assert.ok(!tags.some(({ id }) => id === tag.id));
});

void test("undo and edits that arrive together never lose the edit", async (t) => {
  const { app, page, rpc, web, token, reading } = await start(t);

  for (let round = 0; round < 6; round += 1) {
    /* oxlint-disable no-await-in-loop -- Each round races one undo. */
    const { operationId } = await changeTags(app, token, "assign_tags", 1, [
      "Reading",
    ]);

    assert.ok(operationId);

    const [outcome] = await Promise.all([
      page.undo(operationId),
      (async () => {
        await web.unassign(reading).catch(() => null);
        await web.assign(reading);
      })(),
    ]);

    // Whichever came first, the owner's last edit was to add the tag.
    assert.deepEqual(
      await tagsOn(rpc, 1),
      ["Reading"],
      JSON.stringify(outcome)
    );
    await web.unassign(reading);
    /* oxlint-enable no-await-in-loop */
  }
});
