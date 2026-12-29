import assert from "node:assert/strict";
import { test } from "node:test";

import { changeBatch, taggedLibrary } from "./fixtures/agent-assignments.ts";
import { starred } from "./fixtures/agent-library.ts";
import { manage, startTagWorker } from "./fixtures/agent-tags.ts";

void test("undoing 100 changes reverses the 90 nobody edited since", async (t) => {
  const ids = Array.from({ length: 100 }, (_, index) => index + 1);

  const { app, connect, rpc, page } = await startTagWorker(
    t,
    ...ids.map((id) => starred(id, `acme/repo-${id}`))
  );

  const agent = await connect(manage);
  const other = await connect(manage);
  const reading = await rpc.tags.create({ name: "Reading" });

  const { operationId, changed } = await changeBatch(
    app,
    agent,
    "assign_tags",
    { repositories: ids, tags: ["Reading"] }
  );

  assert.equal(changed, 100);
  assert.ok(operationId);

  // The owner takes the tag off three, and puts it back on two others.
  for (const githubRepoId of [1, 2, 3, 4, 5]) {
    // oxlint-disable-next-line no-await-in-loop
    await rpc.tags.unassign({ githubRepoId, tagId: reading.id });
  }

  for (const githubRepoId of [4, 5]) {
    // oxlint-disable-next-line no-await-in-loop
    await rpc.tags.assign({ githubRepoId, tagId: reading.id });
  }

  // Another client does the same to five more.
  const edited = { repositories: [6, 7, 8, 9, 10], tags: ["Reading"] };
  await changeBatch(app, other, "unassign_tags", edited);
  await changeBatch(app, other, "assign_tags", {
    repositories: [9, 10],
    tags: ["Reading"],
  });

  assert.deepEqual(await page.undo(operationId), {
    status: "undone",
    reversed: 90,
    skipped: 10,
  });

  const library = await taggedLibrary(rpc);
  assert.deepEqual(
    Object.keys(library)
      .filter((name) => library[name].length)
      .toSorted(),
    ["acme/repo-10", "acme/repo-4", "acme/repo-5", "acme/repo-9"]
  );

  const changes = await page.changes();
  const change = changes.find(({ id }) => id === operationId);
  assert.ok(change?.undoneAt);
  assert.partialDeepStrictEqual(change, {
    operation: "assign_tags",
    repositories: { count: 100 },
    reversed: 90,
    skipped: 10,
  });
});

void test("undo removes the tags a batch created unless they are edited or used", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const token = await connect(manage);

  const { operationId, createdTags } = await changeBatch(
    app,
    token,
    "assign_tags",
    {
      repositories: [1],
      tags: ["Unused", "Used", "Renamed"],
      createMissingTags: true,
    }
  );

  assert.ok(operationId);
  const [, used, renamed] = createdTags;
  await rpc.tags.assign({ githubRepoId: 2, tagId: used.id });
  await rpc.tags.rename({ tagId: renamed.id, name: "Mine" });

  assert.deepEqual(await page.undo(operationId), {
    status: "undone",
    reversed: 3,
    skipped: 0,
  });

  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": [],
    "acme/lander": ["Used"],
  });

  const tags = await rpc.tags.list();
  assert.deepEqual(
    tags.map(({ name }) => name),
    ["Mine", "Used"]
  );

  const [change] = await page.changes();
  assert.deepEqual(change.keptTags.toSorted(), ["Renamed", "Used"]);
});
