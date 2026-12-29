import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import {
  changeBatch,
  changeBatchError,
  previewBatch,
  taggedLibrary,
} from "./fixtures/agent-assignments.ts";
import { starred } from "./fixtures/agent-library.ts";
import { startPreviews } from "./fixtures/agent-previews.ts";
import { manage, startTagWorker } from "./fixtures/agent-tags.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { passTime } from "./fixtures/mcp-client.ts";

const secret = { private: true, visibility: "private" };

const minutes = (count: number) => count * 60;

const names = (tags: { name: string }[]) => tags.map(({ name }) => name);

void test("a preview changes nothing until it is applied, and then only once", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander"),
    starred(3, "acme/rover")
  );

  const token = await connect(manage);
  const reading = await rpc.tags.create({ name: "Reading" });
  await rpc.tags.assign({ githubRepoId: 3, tagId: reading.id });
  const before = await taggedLibrary(rpc);

  const { preview, ...proposed } = await previewBatch(
    app,
    token,
    "assign_tags",
    {
      assignments: [
        { repository: "ACME/Rocket", tags: ["reading", "UI"] },
        { repository: 2, tags: ["ui"] },
        { repository: 3, tags: ["Reading"] },
      ],
      createMissingTags: true,
    }
  );

  assert.deepEqual(proposed, {
    matched: 3,
    changed: 2,
    unchanged: 1,
    createdTags: [],
    operationId: null,
  });
  assert.deepEqual(preview.newTags, ["UI"]);

  const lifetime = Date.parse(preview.expiresAt) - Date.now();
  assert.ok(lifetime > 4 * 60_000 && lifetime <= 5 * 60_000, `${lifetime}`);

  assert.deepEqual(await taggedLibrary(rpc), before);
  assert.deepEqual(names(await rpc.tags.list()), ["Reading"]);
  assert.deepEqual(await page.changes(), []);

  const key = randomUUID();

  const apply = async (idempotencyKey = key) =>
    await changeBatch(
      app,
      token,
      "assign_tags",
      { previewId: preview.id },
      idempotencyKey
    );

  const applied = await apply();

  assert.partialDeepStrictEqual(applied, {
    matched: 3,
    changed: 2,
    unchanged: 1,
  });
  assert.deepEqual(names(applied.createdTags), ["UI"]);

  const after = {
    "acme/rocket": ["Reading", "UI"],
    "acme/lander": ["UI"],
    "acme/rover": ["Reading"],
  };

  assert.deepEqual(await taggedLibrary(rpc), after);

  // The answer was lost. By now the preview has expired as well.
  await passTime(app, minutes(6));
  assert.deepEqual(await apply(), applied);
  assert.deepEqual(await taggedLibrary(rpc), after);

  const [change, ...others] = await page.changes();
  assert.deepEqual(others, []);
  assert.equal(change.id, applied.operationId);
  assert.equal(change.repositories.count, 2);

  const { code } = await changeBatchError(app, token, "assign_tags", {
    previewId: preview.id,
  });

  assert.equal(code, "preview_not_found");
});

void test("a preview fails when another repository takes the place of one in it", async (t) => {
  const { rpc, reading, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const tagId = reading.id;
  await rpc.tags.assign({ githubRepoId: 2, tagId });
  const both = { repositories: [1, 2], tags: ["Reading"] };

  // Each time one of the two would change, but not the one in the preview.
  const adding = await preview(both);
  assert.equal(adding.changed, 1);
  await rpc.tags.assign({ githubRepoId: 1, tagId });
  await rpc.tags.unassign({ githubRepoId: 2, tagId });
  await adding.isOutdated();

  const removing = await preview(both, "unassign_tags");
  assert.equal(removing.changed, 1);
  await rpc.tags.assign({ githubRepoId: 2, tagId });
  await rpc.tags.unassign({ githubRepoId: 1, tagId });
  await removing.isOutdated();

  const fresh = await preview(both);
  assert.partialDeepStrictEqual(await fresh.apply(), {
    matched: 2,
    changed: 1,
    unchanged: 1,
  });
  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": ["Reading"],
    "acme/lander": ["Reading"],
  });
});

void test("a preview fails when its filters match another repository instead", async (t) => {
  const { rpc, star, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket", { language: "Rust" }),
    starred(2, "acme/lander", { language: "Go" })
  );

  const kept = await rpc.tags.create({ name: "Kept" });
  const tagId = kept.id;
  await rpc.tags.assign({ githubRepoId: 2, tagId });

  const untagged = await preview({
    filters: { untagged: true },
    tags: ["Reading"],
  });

  await rpc.tags.assign({ githubRepoId: 1, tagId });
  await rpc.tags.unassign({ githubRepoId: 2, tagId });
  await untagged.isOutdated();

  const rust = await preview({
    filters: { languages: ["Rust"] },
    tags: ["Reading"],
  });

  assert.equal(rust.changed, 1);
  star(
    starred(1, "acme/rocket", { language: "Go" }),
    starred(2, "acme/lander", { language: "Rust" })
  );
  await syncAfterCooldown(rpc);
  await rust.isOutdated();
});

void test("a preview by filter applies to exactly what it matched", async (t) => {
  const { rpc, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket", { language: "Rust" }),
    starred(2, "acme/lander", { language: "Go" }),
    starred(3, "vault/plans", { ...secret, language: "Rust" })
  );

  const kept = await rpc.tags.create({ name: "Kept" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: kept.id });

  const tagged = await preview({
    filters: { tags: ["Kept"], untagged: true, languages: ["Rust"] },
    tags: ["Reading"],
  });

  // This connection cannot see it, so it must not notice.
  await rpc.tags.assign({ githubRepoId: 3, tagId: kept.id });
  assert.partialDeepStrictEqual(await tagged.apply(), {
    matched: 1,
    changed: 1,
  });

  const removal = await preview(
    { filters: { tags: ["Reading"] }, tags: ["Reading", "Kept"] },
    "unassign_tags"
  );

  assert.partialDeepStrictEqual(await removal.apply(), {
    matched: 1,
    changed: 1,
  });

  const nothing = await preview({
    filters: { ownerLogin: "nobody" },
    tags: ["Fresh"],
    createMissingTags: true,
  });

  assert.partialDeepStrictEqual(await nothing.apply(), {
    matched: 0,
    changed: 0,
    createdTags: [],
    operationId: null,
  });
  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": [],
    "acme/lander": [],
    "vault/plans": ["Kept"],
  });
});

void test("a preview fails when one of its tags is not the same anymore", async (t) => {
  const { rpc, preview } = await startPreviews(t, starred(1, "acme/rocket"));

  const creating = await preview({
    repositories: [1],
    tags: ["Reading", "Fresh"],
    createMissingTags: true,
  });

  // The same name, but not the tag the preview would create.
  const taken = await rpc.tags.create({ name: "FRESH" });
  await creating.isOutdated();

  const selection = { repositories: [1], tags: ["Fresh"] };
  const renamed = await preview(selection);
  await rpc.tags.rename({ tagId: taken.id, name: "Stale" });
  await renamed.isOutdated();

  const deleted = await preview({ ...selection, tags: ["Stale"] });
  await rpc.tags.delete({ tagId: taken.id });
  await rpc.tags.create({ name: "Stale" });
  await deleted.isOutdated();
});

void test("a preview fails the same way for every repository out of reach", async (t) => {
  const { rpc, star, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const both = { repositories: [1, 2], tags: ["Reading"] };
  const hidden = await preview(both);
  star(starred(1, "acme/rocket"), starred(2, "acme/lander", secret));
  await syncAfterCooldown(rpc);
  await hidden.isOutdated();

  // Swapped by a sync for another star, so the library is as large as before.
  star(starred(1, "acme/rocket"), starred(3, "acme/rover"));
  await syncAfterCooldown(rpc);
  const unstarred = await preview({ ...both, repositories: [1, 3] });
  star(starred(1, "acme/rocket"), starred(4, "acme/probe"));
  await syncAfterCooldown(rpc);
  await unstarred.isOutdated();
});

void test("a tag filter cannot follow a renamed tag when its name moves to another repository", async (t) => {
  const { rpc, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const initial = await rpc.tags.create({ name: "Kept" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: initial.id });

  const pending = await preview({
    filters: { tags: ["Kept"] },
    tags: ["Reading"],
  });

  await rpc.tags.rename({ tagId: initial.id, name: "Archived" });
  const replacement = await rpc.tags.create({ name: "Kept" });
  await rpc.tags.assign({ githubRepoId: 2, tagId: replacement.id });

  await pending.isOutdated();
});

void test("a sync cannot swap two full names and change which tags go to each", async (t) => {
  const { rpc, star, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const pending = await preview({
    assignments: [
      { repository: "ACME/Rocket", tags: ["Reading"] },
      { repository: "acme/lander", tags: ["New"] },
    ],
    createMissingTags: true,
  });

  star(starred(1, "acme/lander"), starred(2, "acme/rocket"));
  await syncAfterCooldown(rpc);
  await pending.isOutdated();
});
