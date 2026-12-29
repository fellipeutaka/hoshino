import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";

import {
  confirmationsOf,
  requestRename,
  statusOf,
} from "./fixtures/agent-confirmations.ts";
import { starred } from "./fixtures/agent-library.ts";
import {
  createTag,
  errorStatus,
  manage,
  openActivity,
  startTagWorker,
} from "./fixtures/agent-tags.ts";
import { githubCode, secondGithub } from "./fixtures/github-oauth.ts";
import { days, passTime, setAgentOptions } from "./fixtures/mcp-client.ts";

/** A tag that an approved request renamed from Reading to Books. */
async function startRenamed(t: TestContext) {
  const worker = await startTagWorker(t, starred(1, "acme/rocket"));
  const { app, connect, rpc, page } = worker;
  const token = await connect(manage);
  const tag = await rpc.tags.create({ name: "Reading" });

  const { confirmationId } = await requestRename(app, token, tag.id, "Books");
  await confirmationsOf(page).approve(confirmationId);
  const [{ id: changeId }] = await page.changes();

  return {
    ...worker,
    token,
    tag,
    renamed: { id: tag.id, name: "Books" },
    confirmationId,
    changeId,
    undo: async () => await page.undo(changeId),
  };
}

void test("undo gives a renamed tag its previous name back", async (t) => {
  const { app, rpc, page, token, tag, confirmationId, changeId, undo } =
    await startRenamed(t);

  // Using the tag is not an edit of its name.
  await rpc.tags.assign({ githubRepoId: 1, tagId: tag.id });

  assert.deepEqual(await undo(), { status: "undone" });
  assert.deepEqual(await rpc.tags.list(), [tag]);

  const { items } = await rpc.stars.list({});
  assert.deepEqual(
    items.map(({ tags }) => tags),
    [[tag]]
  );

  const [change] = await page.changes();
  assert.equal(change.id, changeId);
  assert.ok(change.undoneAt);

  // Neither another tab nor the old link renames the tag again.
  assert.deepEqual(await undo(), { status: "undone" });
  await confirmationsOf(page).approve(confirmationId);
  assert.deepEqual(await rpc.tags.list(), [tag]);
  assert.equal(await page.countChanges(), 1);
  assert.partialDeepStrictEqual(await statusOf(app, token, confirmationId), {
    status: "approved",
  });

  // Asking twice does not disturb a name the owner chose afterwards.
  const papers = { id: tag.id, name: "Papers" };
  await rpc.tags.rename({ tagId: tag.id, name: "Papers" });
  assert.deepEqual(await undo(), { status: "undone" });
  assert.deepEqual(await rpc.tags.list(), [papers]);
});

void test("undo keeps a rename that a later edit replaced", async (t) => {
  const { app, rpc, page, token, tag, renamed, undo } = await startRenamed(t);
  const changed = { status: "conflict", reason: "changed" };

  await rpc.tags.rename({ tagId: tag.id, name: "Papers" });
  assert.deepEqual(await undo(), changed);

  // Back to the approved name, but the owner has edited it since.
  await rpc.tags.rename({ tagId: tag.id, name: "Books" });
  assert.deepEqual(await undo(), changed);
  assert.deepEqual(await rpc.tags.list(), [renamed]);

  // A later approved rename counts too, and can be undone itself.
  const { confirmationId } = await requestRename(app, token, tag.id, "Novels");
  await confirmationsOf(page).approve(confirmationId);
  assert.deepEqual(await undo(), changed);
  const [latest] = await page.changes();
  assert.deepEqual(await page.undo(latest.id), { status: "undone" });
  assert.deepEqual(await rpc.tags.list(), [renamed]);

  await rpc.tags.delete({ tagId: tag.id });
  assert.deepEqual(await undo(), { status: "conflict", reason: "deleted" });
  assert.deepEqual(await rpc.tags.list(), []);
});

void test("undo reports that the previous name is in use and can be repeated", async (t) => {
  const { rpc, page, tag, renamed, undo } = await startRenamed(t);
  const other = await rpc.tags.create({ name: "reading" });

  assert.deepEqual(await undo(), { status: "conflict", reason: "name_taken" });
  assert.deepEqual(await rpc.tags.list(), [renamed, other]);
  const [{ undoneAt }] = await page.changes();
  assert.equal(undoneAt, null);

  await rpc.tags.delete({ tagId: other.id });
  assert.deepEqual(await undo(), { status: "undone" });
  assert.deepEqual(await rpc.tags.list(), [tag]);
});

void test("undoing a rename also works on a tag an agent created", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const token = await connect(manage);
  const created = await createTag(app, token, "Reading");
  const { tag } = created;
  const { confirmationId } = await requestRename(app, token, tag.id, "Books");
  await confirmationsOf(page).approve(confirmationId);
  const [rename] = await page.changes();

  // The rename is a later edit of the tag that undoing its creation would lose.
  assert.deepEqual(await page.undo(created.operationId), {
    status: "conflict",
    reason: "changed",
  });
  assert.deepEqual(await page.undo(rename.id), { status: "undone" });
  assert.deepEqual(await rpc.tags.list(), [tag]);
});

void test("only the owner can undo a rename, within 30 days and after disconnecting", async (t) => {
  const { app, bob, rpc, page, tag, renamed, changeId, undo } =
    await startRenamed(t);

  await bob();
  const other = await openActivity(app, githubCode(secondGithub));
  assert.equal(await errorStatus(other.undo(changeId)), 404);

  const { sessionId } = page;
  const [{ id }] = await page.rpc.connections.list({ sessionId });
  await page.rpc.connections.revoke({ sessionId, connectionId: id });
  await setAgentOptions(app);
  await passTime(app, days(30) - 60);
  assert.deepEqual(await rpc.tags.list(), [renamed]);
  assert.deepEqual(await undo(), { status: "undone" });
  assert.deepEqual(await rpc.tags.list(), [tag]);

  await passTime(app, 61);
  assert.equal(await errorStatus(undo()), 404);
});
