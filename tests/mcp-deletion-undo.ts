import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";

import {
  applyTags,
  changeBatch,
  tagsOn,
} from "./fixtures/agent-assignments.ts";
import {
  confirmationsOf,
  requestDeletion,
  requestRename,
} from "./fixtures/agent-confirmations.ts";
import { starred } from "./fixtures/agent-library.ts";
import {
  createTag,
  errorStatus,
  manage,
  openActivity,
  startTagWorker,
} from "./fixtures/agent-tags.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { githubCode, secondGithub } from "./fixtures/github-oauth.ts";
import {
  days,
  eventually,
  passTime,
  post,
  setAgentOptions,
} from "./fixtures/mcp-client.ts";

const one = starred(1, "acme/one");
const two = starred(2, "acme/two", { private: true, visibility: "private" });
const three = starred(3, "acme/three");

const undone = (reversed: number, skipped = 0) => ({
  status: "undone",
  reversed,
  skipped,
});

const conflict = (reason: string, skipped?: number) => ({
  status: "conflict",
  reason,
  ...(skipped !== undefined && { skipped }),
});

/** Three repositories, an agent without private access, and its owner. */
async function start(t: TestContext) {
  const worker = await startTagWorker(t, one, two, three);
  const { app, connect, rpc, page } = worker;
  const token = await connect(manage);
  const owner = confirmationsOf(page);

  async function approve({ confirmationId }: { confirmationId: string }) {
    const { status } = await owner.approve(confirmationId);
    assert.equal(status, "approved");
    const [{ id }] = await page.changes();

    return id;
  }

  return {
    ...worker,
    token,
    owner,
    /** Put a tag on repositories on the web. */
    assign: async (tagId: string, ...repositories: number[]) => {
      for (const githubRepoId of repositories) {
        // oxlint-disable-next-line no-await-in-loop
        await rpc.tags.assign({ githubRepoId, tagId });
      }
    },
    /** Delete or rename a tag as the agent, approved. Returns the change. */
    remove: async (tagId: string) =>
      await approve(await requestDeletion(app, token, tagId)),
    rename: async (tagId: string, name: string) =>
      await approve(await requestRename(app, token, tagId, name)),
  };
}

void test("undo restores the tag with its ID on every repository it was on", async (t) => {
  const { rpc, page, assign, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Ação" });
  const other = await rpc.tags.create({ name: "Later" });
  await assign(tag.id, 1, 2);
  await assign(other.id, 2);
  const changeId = await remove(tag.id);

  assert.deepEqual(await page.undo(changeId), undone(2));
  assert.deepEqual(await rpc.tags.list(), [tag, other]);
  assert.deepEqual(await tagsOn(rpc, 1), ["Ação"]);
  assert.deepEqual(await tagsOn(rpc, 2), ["Ação", "Later"]);
  assert.deepEqual(await tagsOn(rpc, 3), []);

  // The restored name counts as taken, whatever its capitalization.
  assert.equal(await errorStatus(rpc.tags.create({ name: "AÇÃO" })), 409);

  const [change] = await page.changes();
  assert.partialDeepStrictEqual(change, {
    id: changeId,
    reversed: 2,
    skipped: 0,
  });
  assert.ok(change.undoneAt);

  // Asking again, as another tab could, does not repeat or revert anything.
  await rpc.tags.unassign({ githubRepoId: 1, tagId: tag.id });
  await rpc.tags.rename({ tagId: tag.id, name: "Papers" });
  assert.deepEqual(await page.undo(changeId), undone(2));
  assert.deepEqual(await tagsOn(rpc, 1), []);
  await rpc.tags.delete({ tagId: tag.id });
  assert.deepEqual(await page.undo(changeId), undone(2));
  assert.deepEqual(await rpc.tags.list(), [other]);
  assert.equal(await page.countChanges(), 1);
});

void test("undo restores a tag that no repository had", async (t) => {
  const { rpc, page, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Reading" });
  const changeId = await remove(tag.id);

  assert.deepEqual(await page.undo(changeId), undone(0));
  assert.deepEqual(await rpc.tags.list(), [tag]);
});

void test("undo never merges into another tag that took the name", async (t) => {
  const { rpc, page, assign, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Reading" });
  await assign(tag.id, 1, 2);
  const changeId = await remove(tag.id);
  const recreated = await rpc.tags.create({ name: "reading" });
  await assign(recreated.id, 3);

  assert.deepEqual(await page.undo(changeId), conflict("name_taken"));
  assert.deepEqual(await rpc.tags.list(), [recreated]);
  assert.deepEqual(await tagsOn(rpc, 1), []);
  assert.deepEqual(await tagsOn(rpc, 3), ["reading"]);
  const [{ undoneAt }] = await page.changes();
  assert.equal(undoneAt, null);

  // Once the name is free, both tags exist side by side.
  await rpc.tags.rename({ tagId: recreated.id, name: "Papers" });
  assert.deepEqual(await page.undo(changeId), undone(2));
  assert.deepEqual(await rpc.tags.list(), [
    { id: recreated.id, name: "Papers" },
    tag,
  ]);
  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);
  assert.deepEqual(await tagsOn(rpc, 3), ["Papers"]);
});

void test("undo restores links to inactive repositories without starring them again", async (t) => {
  const { rpc, star, page, assign, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Reading" });
  await assign(tag.id, 1, 2, 3);
  star(two, three);
  await syncAfterCooldown(rpc);
  const changeId = await remove(tag.id);
  // Another one goes away while the tag is deleted.
  star(three);
  await syncAfterCooldown(rpc);

  assert.deepEqual(await page.undo(changeId), undone(3));

  const { items } = await rpc.stars.list({});
  assert.deepEqual(
    items.map(({ githubRepoId }) => githubRepoId),
    [3]
  );
  star(one, two, three);
  await syncAfterCooldown(rpc);
  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);
  assert.deepEqual(await tagsOn(rpc, 2), ["Reading"]);
});

void test("undo skips and counts repositories that Hoshino no longer has", async (t) => {
  const { app, rpc, page, assign, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Reading" });
  await assign(tag.id, 1, 2);
  const changeId = await remove(tag.id);

  // Hoshino keeps every repository until the account is deleted, so remove one
  // from the database itself.
  const db = await app.getD1Database("DB");
  await db.exec("DELETE FROM star WHERE github_repo_id = 2");

  assert.deepEqual(await page.undo(changeId), undone(1, 1));
  assert.deepEqual(await rpc.tags.list(), [tag]);
  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);
  const [change] = await page.changes();
  assert.partialDeepStrictEqual(change, { reversed: 1, skipped: 1 });
});

void test("Activity still offers undo when the only repository is gone", async (t) => {
  const { app, rpc, page, assign, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Reading" });
  await assign(tag.id, 2);
  const changeId = await remove(tag.id);

  const db = await app.getD1Database("DB");
  await db.exec("DELETE FROM star WHERE github_repo_id = 2");

  const [change] = await page.changes();
  assert.deepEqual(change.repositories, { count: 1, example: null });
  assert.deepEqual(await page.undo(changeId), undone(0, 1));
  assert.deepEqual(await rpc.tags.list(), [tag]);
});

void test("an agent's earlier assignments can still be undone after a deletion was", async (t) => {
  const { app, rpc, page, token, assign, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Reading" });
  await assign(tag.id, 1);
  const removed = await applyTags(app, token, "unassign_tags", 1, [tag.id]);
  const added = await applyTags(app, token, "assign_tags", 1, [tag.id]);
  const later = await applyTags(app, token, "assign_tags", 3, [tag.id]);
  const deleted = await remove(tag.id);

  // Without the tag there is nothing to put back or take away.
  assert.deepEqual(await page.undo(added), conflict("edited", 1));
  assert.deepEqual(await page.undo(removed), conflict("edited", 1));
  assert.deepEqual(await rpc.tags.list(), []);

  assert.deepEqual(await page.undo(deleted), undone(2));
  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);
  assert.deepEqual(await page.undo(removed), conflict("edited", 1));
  assert.deepEqual(await page.undo(added), undone(1));
  assert.deepEqual(await tagsOn(rpc, 1), []);
  assert.deepEqual(await page.undo(removed), undone(1));
  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);

  // The owner replaced this link after the tag came back, so it is theirs now.
  await rpc.tags.unassign({ githubRepoId: 3, tagId: tag.id });
  await assign(tag.id, 3);
  assert.deepEqual(await page.undo(later), conflict("edited", 1));
  assert.deepEqual(await tagsOn(rpc, 3), ["Reading"]);
});

void test("a removal from before the deletion stays apart from it", async (t) => {
  const { app, rpc, page, token, assign, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Reading" });
  await assign(tag.id, 1, 3);
  const removed = await applyTags(app, token, "unassign_tags", 1, [tag.id]);
  const first = await remove(tag.id);

  assert.deepEqual(await page.undo(first), undone(1));
  assert.deepEqual(await tagsOn(rpc, 1), []);
  assert.deepEqual(await page.undo(removed), undone(1));
  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);

  // Deleting it again is a change of its own.
  const second = await remove(tag.id);
  assert.deepEqual(await page.undo(first), undone(1));
  assert.deepEqual(await rpc.tags.list(), []);
  assert.deepEqual(await page.undo(second), undone(2));
  assert.deepEqual(await rpc.tags.list(), [tag]);
});

void test("a batch that created a deleted tag can be undone after it is restored", async (t) => {
  const { app, rpc, page, token, remove } = await start(t);

  const { operationId, createdTags } = await changeBatch(
    app,
    token,
    "assign_tags",
    { repositories: [1, 3], tags: ["Fresh"], createMissingTags: true }
  );

  assert.ok(operationId);
  const [tag] = createdTags;
  const deleted = await remove(tag.id);
  assert.deepEqual(await page.undo(operationId), conflict("edited", 2));

  assert.deepEqual(await page.undo(deleted), undone(2));
  assert.deepEqual(await page.undo(operationId), undone(2));
  assert.deepEqual(await tagsOn(rpc, 1), []);

  // The owner restored the tag itself, so undoing the batch keeps it.
  assert.deepEqual(await rpc.tags.list(), [tag]);
  const changes = await page.changes();
  const batch = changes.find(({ id }) => id === operationId);
  assert.deepEqual(batch?.keptTags, ["Fresh"]);
});

void test("creating and renaming a tag stay in conflict after it was deleted and restored", async (t) => {
  const { app, rpc, page, token, remove, rename } = await start(t);
  const { tag, operationId: created } = await createTag(app, token, "Reading");
  const renamed = await rename(tag.id, "Books");
  const books = { id: tag.id, name: "Books" };
  const deleted = await remove(tag.id);

  assert.deepEqual(await page.undo(renamed), conflict("deleted"));
  assert.deepEqual(await page.undo(created), conflict("deleted"));
  assert.deepEqual(await page.undo(deleted), undone(0));
  assert.deepEqual(await rpc.tags.list(), [books]);

  // The owner chose to keep the tag, which counts as an edit like any other.
  assert.deepEqual(await page.undo(renamed), conflict("changed"));
  assert.deepEqual(await page.undo(created), conflict("changed"));
  assert.deepEqual(await rpc.tags.list(), [books]);
});

void test("restoring a tag does not revive requests from before", async (t) => {
  const { app, rpc, page, token, owner, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Reading" });
  const rename = await requestRename(app, token, tag.id, "Books");
  const deletion = await requestDeletion(app, token, tag.id);
  await page.undo(await remove(tag.id));

  for (const { confirmationId } of [rename, deletion]) {
    // oxlint-disable-next-line no-await-in-loop
    assert.partialDeepStrictEqual(await owner.approve(confirmationId), {
      status: "pending",
      problem: "changed",
    });
  }

  assert.deepEqual(await rpc.tags.list(), [tag]);
});

void test("only the owner can restore a tag, within 30 days and after disconnecting", async (t) => {
  const { app, bob, rpc, page, assign, remove } = await start(t);
  const tag = await rpc.tags.create({ name: "Reading" });
  await assign(tag.id, 1, 2);
  const changeId = await remove(tag.id);

  await bob();
  const other = await openActivity(app, githubCode(secondGithub));
  assert.equal(await errorStatus(other.undo(changeId)), 404);
  assert.deepEqual(await other.rpc.tags.list(), []);

  const { sessionId } = page;
  const [{ id }] = await page.rpc.connections.list({ sessionId });
  await page.rpc.connections.revoke({ sessionId, connectionId: id });
  await setAgentOptions(app);
  await passTime(app, days(30) - 60);
  assert.deepEqual(await page.undo(changeId), undone(2));
  assert.deepEqual(await rpc.tags.list(), [tag]);
  assert.deepEqual(await tagsOn(rpc, 2), ["Reading"]);
});

/** Everything stored about deleted tags. It cannot be seen from outside. */
async function recoveryData({ app }: Awaited<ReturnType<typeof start>>) {
  const db = await app.getD1Database("DB");

  const tables = await db.batch(
    [
      "agent_change",
      "agent_change_tag",
      "agent_change_assignment",
      "agent_confirmation",
    ].map((table) => db.prepare(`SELECT * FROM ${table}`))
  );

  return tables.flatMap(({ results }) => results);
}

void test("a deleted tag cannot be restored after 30 days, and its data is erased", async (t) => {
  const context = await start(t);
  const { app, rpc, page, assign, remove } = context;
  const tag = await rpc.tags.create({ name: "Reading" });
  await assign(tag.id, 1, 2);
  const changeId = await remove(tag.id);
  assert.notDeepEqual(await recoveryData(context), []);

  await passTime(app, days(30) + 1);
  assert.equal(await errorStatus(page.undo(changeId)), 404);
  assert.deepEqual(await page.changes(), []);
  assert.deepEqual(await rpc.tags.list(), []);

  // A new Worker instance has not cleaned up yet. Opening Activity does.
  await setAgentOptions(app, { writes: true });
  await page.changes();
  await eventually(async () => {
    assert.deepEqual(await recoveryData(context), []);
  });
});

void test("deleting the account erases what could restore a tag at once", async (t) => {
  const context = await start(t);
  const { app, rpc, page, assign, remove } = context;
  const tag = await rpc.tags.create({ name: "Reading" });
  await assign(tag.id, 1, 2);
  const changeId = await remove(tag.id);

  const { cookie, sessionId } = page;
  const deleted = await post(app, "/delete-account", { sessionId }, cookie);
  assert.equal(deleted.status, 200, await deleted.text());
  assert.deepEqual(await recoveryData(context), []);

  const again = await openActivity(app);
  assert.equal(await errorStatus(again.undo(changeId)), 404);
  assert.deepEqual(await again.rpc.tags.list(), []);
});

void test("restoring races with other edits without losing them", async (t) => {
  const { rpc, page, assign, remove } = await start(t);

  for (let round = 0; round < 4; round += 1) {
    /* oxlint-disable no-await-in-loop -- Each round races one undo. */
    const tag = await rpc.tags.create({ name: "Reading" });
    await assign(tag.id, 1);
    const changeId = await remove(tag.id);

    const [first, second, created] = await Promise.all([
      page.undo(changeId),
      page.undo(changeId),
      rpc.tags.create({ name: "reading" }).catch(() => null),
    ]);

    const tags = await rpc.tags.list();
    assert.deepEqual(first, second);
    assert.deepEqual(tags, [created ?? tag]);
    assert.deepEqual(await tagsOn(rpc, 1), created ? [] : ["Reading"]);
    await rpc.tags.delete({ tagId: tags[0].id });
    /* oxlint-enable no-await-in-loop */
  }
});
