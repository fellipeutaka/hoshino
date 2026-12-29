import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import {
  changeBatch,
  changeBatchError,
  tagsOn,
  taggedLibrary,
} from "./fixtures/agent-assignments.ts";
import { starred } from "./fixtures/agent-library.ts";
import { manage, startTagWorker } from "./fixtures/agent-tags.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { callMcp } from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

const secret = { private: true, visibility: "private" };

const names = (tags: { name: string }[]) => tags.map(({ name }) => name);

void test("one batch gives each repository its own tags", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander"),
    starred(3, "acme/rover")
  );

  const token = await connect(manage);
  const frontend = await rpc.tags.create({ name: "Frontend" });
  await rpc.tags.create({ name: "Backend" });
  await rpc.tags.create({ name: "Edge" });
  await rpc.tags.assign({ githubRepoId: 3, tagId: frontend.id });

  const { operationId, ...counts } = await changeBatch(
    app,
    token,
    "assign_tags",
    {
      assignments: [
        { repository: "acme/rocket", tags: ["frontend"] },
        { repository: 2, tags: ["Backend", "edge"] },
        { repository: 3, tags: [frontend.id] },
      ],
    }
  );

  assert.deepEqual(counts, {
    matched: 3,
    changed: 2,
    unchanged: 1,
    createdTags: [],
  });
  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": ["Frontend"],
    "acme/lander": ["Backend", "Edge"],
    "acme/rover": ["Frontend"],
  });

  const [change, ...older] = await page.changes();
  assert.deepEqual(older, []);
  assert.equal(change.id, operationId);
  assert.equal(change.repositories.count, 2);
});

void test("a repository named twice counts once and gets every tag", async (t) => {
  const { app, connect, rpc } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const token = await connect(manage);
  await rpc.tags.create({ name: "Reading" });
  await rpc.tags.create({ name: "Later" });

  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "assign_tags", {
      repositories: [1, "1", "Acme/Rocket", 2],
      tags: ["Reading", "reading"],
    }),
    { matched: 2, changed: 2, unchanged: 0 }
  );

  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "assign_tags", {
      assignments: [
        { repository: 1, tags: ["Reading"] },
        { repository: "acme/rocket", tags: ["Later"] },
      ],
    }),
    { matched: 1, changed: 1, unchanged: 0 }
  );

  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": ["Later", "Reading"],
    "acme/lander": ["Reading"],
  });
});

void test("tagging the untagged covers all of them, once, even if the answer is lost", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander"),
    starred(3, "acme/rover"),
    starred(4, "vault/plans", secret)
  );

  const token = await connect(manage);
  const triage = await rpc.tags.create({ name: "Triage" });
  const kept = await rpc.tags.create({ name: "Kept" });
  await rpc.tags.assign({ githubRepoId: 3, tagId: kept.id });

  const selection = { filters: { untagged: true }, tags: ["Triage"] };
  const key = randomUUID();

  const lost = await callMcp(app, token, {
    tool: {
      name: "assign_tags",
      arguments: { ...selection, idempotencyKey: key },
    },
  });

  await lost.body?.cancel();

  const retry = async () =>
    await changeBatch(app, token, "assign_tags", selection, key);

  const first = await retry();
  assert.partialDeepStrictEqual(first, { matched: 2, changed: 2 });

  const expected = {
    "acme/rocket": ["Triage"],
    "acme/lander": ["Triage"],
    "acme/rover": ["Kept"],
    // Untagged too, but this connection cannot see it.
    "vault/plans": [],
  };

  assert.deepEqual(await taggedLibrary(rpc), expected);

  // The filter matches this one again. A retry must not notice.
  await rpc.tags.unassign({ githubRepoId: 1, tagId: triage.id });
  assert.deepEqual(await retry(), first);
  assert.deepEqual(await taggedLibrary(rpc), {
    ...expected,
    "acme/rocket": [],
  });
  assert.equal(await page.countChanges(), 1);

  // A new request selects again.
  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "assign_tags", selection),
    { matched: 1, changed: 1 }
  );
  assert.deepEqual(await changeBatch(app, token, "assign_tags", selection), {
    matched: 0,
    changed: 0,
    unchanged: 0,
    createdTags: [],
    operationId: null,
  });
  assert.equal(await page.countChanges(), 2);
});

void test("a filter selects tags to remove as well", async (t) => {
  const { app, connect, rpc } = await startTagWorker(
    t,
    starred(1, "acme/rocket", { language: "Rust" }),
    starred(2, "acme/lander", { language: "Go" })
  );

  const token = await connect(manage);
  const old = await rpc.tags.create({ name: "Old" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: old.id });
  await rpc.tags.assign({ githubRepoId: 2, tagId: old.id });

  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "unassign_tags", {
      filters: { tags: ["old"], languages: ["Rust"] },
      tags: ["Old"],
    }),
    { matched: 1, changed: 1 }
  );
  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": [],
    "acme/lander": ["Old"],
  });
});

void test("missing tags are created only on request and reuse existing names", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const token = await connect(manage);
  const frontend = await rpc.tags.create({ name: "Frontend" });

  const selection = {
    assignments: [
      { repository: 1, tags: ["frontend", "UI"] },
      { repository: 2, tags: ["ui", "Edge"] },
    ],
  };

  for (const createMissingTags of [undefined, false]) {
    // oxlint-disable-next-line no-await-in-loop
    const refused = await changeBatchError(app, token, "assign_tags", {
      ...selection,
      ...(createMissingTags === false && { createMissingTags }),
    });

    assert.equal(refused.code, "tag_not_found");
    assert.deepEqual(refused.unknownTags, ["UI", "ui", "Edge"]);
  }

  const { createdTags, operationId, ...counts } = await changeBatch(
    app,
    token,
    "assign_tags",
    { ...selection, createMissingTags: true }
  );

  assert.deepEqual(counts, { matched: 2, changed: 2, unchanged: 0 });
  assert.deepEqual(names(createdTags), ["UI", "Edge"]);
  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": ["Frontend", "UI"],
    "acme/lander": ["Edge", "UI"],
  });

  const tags = await rpc.tags.list();
  assert.deepEqual(
    tags.map(({ id, name }) => ({ id, name })),
    [createdTags[1], { id: frontend.id, name: "Frontend" }, createdTags[0]]
  );

  const [change] = await page.changes();
  assert.equal(change.id, operationId);
  assert.deepEqual(change.createdTags.toSorted(), ["Edge", "UI"]);
});

/** Assign tags to repository 1 or a filter, creating those that are missing. */
const creating = (tags: string[], filters?: JsonObject) => ({
  ...(filters ? { filters } : { repositories: [1] }),
  tags,
  createMissingTags: true,
});

void test("tags are not created from IDs, long names or without a repository", async (t) => {
  const { app, connect, rpc } = await startTagWorker(
    t,
    starred(1, "acme/rocket")
  );

  const token = await connect(manage);
  const deleted = await rpc.tags.create({ name: "Deleted" });
  await rpc.tags.delete({ tagId: deleted.id });

  const byId = await changeBatchError(
    app,
    token,
    "assign_tags",
    creating(["Fresh", deleted.id])
  );

  assert.equal(byId.code, "tag_not_found");
  assert.deepEqual(byId.unknownTags, [deleted.id]);

  const long = "x".repeat(51);

  const tooLong = await changeBatchError(
    app,
    token,
    "assign_tags",
    creating(["Fresh", long])
  );

  assert.equal(tooLong.code, "invalid_input");
  assert.deepEqual(tooLong.unknownTags, [long]);

  const tooMany = await changeBatchError(app, token, "assign_tags", {
    assignments: Array.from({ length: 6 }, (_, row) => ({
      repository: 1,
      tags: Array.from({ length: 17 }, (__, column) => `T${row}-${column}`),
    })),
    createMissingTags: true,
  });

  assert.equal(tooMany.code, "invalid_input");
  assert.match(tooMany.message, /at most 100 tags.*needs 102/u);

  const { code } = await changeBatchError(
    app,
    token,
    "unassign_tags",
    creating(["Fresh"])
  );

  assert.equal(code, "invalid_input");

  assert.deepEqual(
    await changeBatch(
      app,
      token,
      "assign_tags",
      creating(["Fresh"], { ownerLogin: "nobody" })
    ),
    {
      matched: 0,
      changed: 0,
      unchanged: 0,
      createdTags: [],
      operationId: null,
    }
  );
  assert.deepEqual(await rpc.tags.list(), []);
});

/** A valid batch that creates a tag, up to its last repository. */
const endingWith = (last: number | string) => ({
  assignments: [
    { repository: 1, tags: ["Reading", "Fresh"] },
    { repository: 2, tags: ["Reading"] },
    { repository: last, tags: ["Reading"] },
  ],
  createMissingTags: true,
});

void test("one target out of reach rejects the whole batch", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander"),
    starred(3, "vault/plans", secret)
  );

  const token = await connect(manage);
  await rpc.tags.create({ name: "Reading" });
  const key = randomUUID();

  const answers = [];

  for (const last of [3, "vault/plans", 99, "vault/nothing"]) {
    const { unknownRepositories, ...answer } =
      // oxlint-disable-next-line no-await-in-loop
      await changeBatchError(app, token, "assign_tags", endingWith(last), key);

    assert.deepEqual(unknownRepositories, [last]);
    answers.push(answer);
  }

  assert.equal(answers[0].code, "not_found");

  for (const answer of answers) {
    assert.deepEqual(answer, answers[0]);
  }

  // Every unknown reference at once, so an agent can drop them all.
  const { unknownRepositories } = await changeBatchError(
    app,
    token,
    "assign_tags",
    { repositories: [3, 1, 99, "99", "vault/nothing"], tags: ["Nothing"] }
  );

  assert.deepEqual(unknownRepositories, [3, 99, "vault/nothing"]);

  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": [],
    "acme/lander": [],
    "vault/plans": [],
  });
  assert.deepEqual(names(await rpc.tags.list()), ["Reading"]);
  assert.deepEqual(await page.changes(), []);

  // The failures left the key free.
  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "assign_tags", endingWith(2), key),
    { matched: 2, changed: 2 }
  );
});

void test("an ambiguous name rejects the whole batch", async (t) => {
  const { app, connect, rpc, star } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  // A partial sync keeps the entry whose name another repository took.
  star(
    starred(2, "acme/lander"),
    starred(3, "acme/rocket", { is_template: null })
  );
  await syncAfterCooldown(rpc);
  await rpc.tags.create({ name: "Reading" });
  const token = await connect(manage);

  const { code, candidates } = await changeBatchError(
    app,
    token,
    "assign_tags",
    { repositories: [2, "acme/rocket"], tags: ["Reading"] }
  );

  assert.equal(code, "ambiguous_repository");
  assert.partialDeepStrictEqual(candidates, [
    { githubRepoId: 1 },
    { githubRepoId: 3 },
  ]);
  assert.deepEqual(await tagsOn(rpc, 2), []);
});

void test("a batch stops at 500 repositories", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    ...Array.from({ length: 501 }, (_, index) =>
      starred(index + 1, `acme/repo-${index + 1}`, {
        language: index === 500 ? "Go" : "Rust",
      })
    )
  );

  const token = await connect(manage);
  await rpc.tags.create({ name: "Reading" });

  const refused = await changeBatchError(app, token, "assign_tags", {
    filters: { untagged: true },
    tags: ["Reading", "Fresh"],
    createMissingTags: true,
  });

  assert.partialDeepStrictEqual(refused, {
    code: "too_many_repositories",
    total: 501,
    limit: 500,
  });

  const { code } = await changeBatchError(app, token, "assign_tags", {
    repositories: Array.from({ length: 501 }, (_, index) => index + 1),
    tags: ["Reading"],
  });

  assert.equal(code, "invalid_input");
  assert.deepEqual(await page.changes(), []);
  assert.deepEqual(names(await rpc.tags.list()), ["Reading"]);

  assert.partialDeepStrictEqual(
    await changeBatch(app, token, "assign_tags", {
      filters: { untagged: true, languages: ["Rust"] },
      tags: ["Reading"],
    }),
    { matched: 500, changed: 500 }
  );
});

void test("a selection has to be explicit and complete", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket")
  );

  await rpc.tags.create({ name: "Reading" });
  const token = await connect(manage);
  const tags = ["Reading"];
  const assignments = [{ repository: 1, tags }];

  const incomplete: JsonObject[] = [
    { tags },
    { repositories: [1] },
    { repositories: [], tags },
    { repositories: [1], tags: [] },
    { filters: { untagged: true } },
    { assignments, tags },
    { assignments, repositories: [1] },
    { repositories: [1], filters: { untagged: true }, tags },
    // Blank filters are inactive and would select more than was meant.
    { filters: {}, tags },
    { filters: { search: " " }, tags },
    { filters: { ownerLogin: "", isArchived: false }, tags },
    { filters: { languages: [], untagged: true }, tags },
    { filters: { language: "Rust" }, tags },
  ];

  for (const selection of incomplete) {
    for (const tool of ["assign_tags", "unassign_tags"] as const) {
      // oxlint-disable-next-line no-await-in-loop
      const { code } = await changeBatchError(app, token, tool, selection);
      assert.equal(code, "invalid_input", JSON.stringify(selection));
    }
  }

  const { code } = await changeBatchError(app, token, "assign_tags", {
    filters: { visibility: "private" },
    tags,
  });

  assert.equal(code, "permission_required");
  assert.deepEqual(await tagsOn(rpc, 1), []);
  assert.deepEqual(await page.changes(), []);
});
