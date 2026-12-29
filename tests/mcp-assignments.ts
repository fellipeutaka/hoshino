import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import {
  changeTags,
  changeTagsError,
  tagsOn,
} from "./fixtures/agent-assignments.ts";
import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import {
  errorSchema,
  manage,
  openActivity,
  startTagWorker,
} from "./fixtures/agent-tags.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { callTool } from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

void test("an agent adds and removes tags on one repository", async (t) => {
  const { app, connect, rpc } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const token = await connect(manage);
  const frontend = await rpc.tags.create({ name: "Frontend" });
  const later = await rpc.tags.create({ name: "Later" });
  const kept = await rpc.tags.create({ name: "Kept" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: kept.id });
  await rpc.tags.assign({ githubRepoId: 2, tagId: later.id });

  // Names ignore case, and naming a tag twice is the same as once.
  const added = await changeTags(app, token, "assign_tags", "Acme/Rocket", [
    "frontend",
    " FRONTEND ",
    frontend.id,
    later.id,
  ]);

  assert.partialDeepStrictEqual(added, {
    matched: 1,
    changed: 1,
    unchanged: 0,
  });
  assert.ok(added.operationId);
  assert.deepEqual(await tagsOn(rpc, 1), ["Frontend", "Kept", "Later"]);

  const removed = await changeTags(app, token, "unassign_tags", 1, ["LATER"]);
  assert.partialDeepStrictEqual(removed, { matched: 1, changed: 1 });
  assert.notEqual(removed.operationId, added.operationId);

  assert.deepEqual(await tagsOn(rpc, 1), ["Frontend", "Kept"]);
  assert.deepEqual(await tagsOn(rpc, 2), ["Later"]);
  assert.deepEqual(await rpc.tags.list(), [frontend, kept, later]);
});

void test("a request that changes nothing succeeds without history", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket")
  );

  const token = await connect(manage);
  const reading = await rpc.tags.create({ name: "Reading" });

  const unchanged = {
    matched: 1,
    changed: 0,
    unchanged: 1,
    createdTags: [],
    operationId: null,
  };

  assert.deepEqual(
    await changeTags(app, token, "unassign_tags", 1, ["Reading"]),
    unchanged
  );

  await rpc.tags.assign({ githubRepoId: 1, tagId: reading.id });
  assert.deepEqual(
    await changeTags(app, token, "assign_tags", 1, ["Reading"]),
    unchanged
  );

  assert.deepEqual(await tagsOn(rpc, 1), ["Reading"]);
  assert.deepEqual(await page.changes(), []);
});

void test("a retry returns the first outcome whatever happened since", async (t) => {
  const { app, connect, rpc, star, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const token = await connect(manage);
  const reading = await rpc.tags.create({ name: "Reading" });
  await rpc.tags.create({ name: "Later" });
  const key = randomUUID();

  const retry = async () =>
    await changeTags(
      app,
      token,
      "assign_tags",
      "acme/rocket",
      ["Reading"],
      key
    );

  const answers = await Promise.all(Array.from({ length: 6 }, retry));
  const [first] = answers;
  assert.equal(first.changed, 1);

  for (const answer of answers) {
    assert.deepEqual(answer, first);
  }

  // The agent cannot redo what the owner has edited since.
  await rpc.tags.unassign({ githubRepoId: 1, tagId: reading.id });
  assert.deepEqual(await retry(), first);
  assert.deepEqual(await tagsOn(rpc, 1), []);

  // Neither name resolves anymore.
  await rpc.tags.delete({ tagId: reading.id });
  star(starred(2, "acme/lander"));
  await syncAfterCooldown(rpc);
  assert.deepEqual(await retry(), first);
  assert.equal(await page.countChanges(), 1);

  for (const [tool, tags] of [
    ["assign_tags", ["Later"]],
    ["unassign_tags", ["Reading"]],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await changeTagsError(
      app,
      token,
      tool,
      "acme/rocket",
      [...tags],
      key
    );

    assert.equal(code, "idempotency_key_reused");
  }
});

void test("agents that change the same tag together record it once", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket")
  );

  const tokens = [await connect(manage), await connect(manage)];
  await rpc.tags.create({ name: "Reading" });

  const answers = await Promise.all(
    Array.from(
      { length: 6 },
      async (_, index) =>
        await changeTags(app, tokens[index % 2], "assign_tags", 1, ["Reading"])
    )
  );

  const changed = answers.filter((answer) => answer.changed === 1);
  assert.equal(changed.length, 1);

  const changes = await page.changes();
  assert.deepEqual(
    changes.map(({ id }) => id),
    [changed[0].operationId]
  );
});

void test("repositories out of reach fail like missing ones", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t, { writes: true });
  const gone = starred(5, "acme/gone");

  const kept = [
    starred(1, "acme/open"),
    starred(2, "vault/plans", { private: true, visibility: "private" }),
    starred(3, "vault/internal", { private: true, visibility: "internal" }),
    starred(4, "acme/unknown", { visibility: undefined }),
  ];

  const { rpc, connect, star } = await alice(...kept, gone);
  const other = await bob(starred(6, "other/repo"));
  const page = await openActivity(app);
  const reading = await rpc.tags.create({ name: "Reading" });
  const used = await rpc.tags.create({ name: "Used" });

  for (const githubRepoId of [2, 3, 4, 5]) {
    // oxlint-disable-next-line no-await-in-loop
    await rpc.tags.assign({ githubRepoId, tagId: used.id });
  }

  star(...kept);
  await syncAfterCooldown(rpc);

  const token = await connect(manage);

  const { unknownRepositories, ...missing } = await changeTagsError(
    app,
    token,
    "assign_tags",
    99,
    ["Reading"]
  );

  assert.equal(missing.code, "not_found");
  assert.deepEqual(unknownRepositories, [99]);

  const hidden = [2, "vault/plans", 3, "vault/internal", 4, "acme/unknown"];

  // Even when nothing would change, and whether or not the tag exists.
  for (const repository of [...hidden, 5, "acme/gone", 6, "other/repo"]) {
    for (const [tool, tag] of [
      ["assign_tags", "Reading"],
      ["assign_tags", "Used"],
      ["unassign_tags", "Used"],
      ["assign_tags", "No such tag"],
    ] as const) {
      assert.deepEqual(
        // oxlint-disable-next-line no-await-in-loop
        await changeTagsError(app, token, tool, repository, [tag]),
        // Nothing but the agent's own reference tells the answers apart.
        { ...missing, unknownRepositories: [repository] },
        `${tool} ${repository} ${tag}`
      );
    }
  }

  assert.deepEqual(await tagsOn(rpc, 2), ["Used"]);
  assert.deepEqual(await page.changes(), []);
  assert.deepEqual(await tagsOn(other.rpc, 6), []);

  // Private access opens private repositories only.
  const trusted = await connect(`stars:read:private ${manage}`);

  const { changed } = await changeTags(app, trusted, "assign_tags", 2, [
    reading.id,
  ]);

  assert.equal(changed, 1);
  assert.deepEqual(await tagsOn(rpc, 2), ["Reading", "Used"]);
  assert.deepEqual(
    await changeTagsError(app, trusted, "assign_tags", 3, ["Reading"]),
    { ...missing, unknownRepositories: [3] }
  );
});

void test("another owner's tags and repositories stay out of reach", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t, { writes: true });
  const shared = starred(1, "acme/rocket");
  const owner = await alice(shared);
  const other = await bob(shared);
  const mine = await owner.rpc.tags.create({ name: "Reading" });
  const theirs = await other.rpc.tags.create({ name: "Reading" });
  const secret = await other.rpc.tags.create({ name: "Secret plans" });
  const token = await owner.connect(manage);

  for (const reference of [theirs.id, secret.id, "Secret plans", "Nothing"]) {
    // oxlint-disable-next-line no-await-in-loop
    const refused = await changeTagsError(app, token, "assign_tags", 1, [
      "Reading",
      reference,
    ]);

    assert.equal(refused.code, "tag_not_found");
    assert.deepEqual(refused.unknownTags, [reference]);
  }

  // One tag that does not resolve stops the others too.
  assert.deepEqual(await tagsOn(owner.rpc, 1), []);

  await changeTags(app, token, "assign_tags", 1, [mine.id]);
  assert.deepEqual(await tagsOn(owner.rpc, 1), ["Reading"]);
  assert.deepEqual(await tagsOn(other.rpc, 1), []);
});

void test("a name shared by several repositories needs an ID", async (t) => {
  const { app, connect, rpc, star, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "vault/rocket", { private: true, visibility: "private" })
  );

  await rpc.tags.create({ name: "Reading" });

  // A partial sync keeps the entry whose name another repository took.
  star(
    starred(3, "acme/rocket", { is_template: null }),
    starred(4, "vault/rocket", { is_template: null })
  );
  await syncAfterCooldown(rpc);

  const token = await connect(manage);

  const { code, candidates } = await changeTagsError(
    app,
    token,
    "assign_tags",
    "acme/rocket",
    ["Reading"]
  );

  assert.equal(code, "ambiguous_repository");
  assert.partialDeepStrictEqual(candidates, [
    { githubRepoId: 1 },
    { githubRepoId: 3 },
  ]);
  assert.deepEqual(await page.changes(), []);

  // The hidden namesake is neither changed nor mentioned.
  await changeTags(app, token, "assign_tags", "vault/rocket", ["Reading"]);
  await changeTags(app, token, "assign_tags", 3, ["Reading"]);
  assert.deepEqual(
    await Promise.all([1, 2, 3, 4].map(async (id) => await tagsOn(rpc, id))),
    [[], [], ["Reading"], ["Reading"]]
  );
});

void test("a request has to be complete and permitted", async (t) => {
  const { app, connect, rpc } = await startTagWorker(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  await rpc.tags.create({ name: "Reading" });
  const token = await connect(manage);
  const idempotencyKey = randomUUID();
  const target = { repository: 1, tags: ["Reading"] };

  const incomplete: JsonObject[] = [
    { assignments: [target] },
    { idempotencyKey },
    { assignments: [], idempotencyKey },
    { assignments: [{ ...target, tags: [] }], idempotencyKey },
    { assignments: [{ ...target, tags: [" "] }], idempotencyKey },
    {
      assignments: [
        { repository: 1, tags: Array.from({ length: 21 }, () => "Reading") },
      ],
      idempotencyKey,
    },
  ];

  for (const args of incomplete) {
    for (const tool of ["assign_tags", "unassign_tags"]) {
      // oxlint-disable-next-line no-await-in-loop
      const { isError, body } = await callTool(app, token, tool, args);
      assert.equal(isError, true, JSON.stringify(args));
      assert.equal(errorSchema.parse(body).error.code, "invalid_input");
    }
  }

  const reader = await connect("stars:read stars:read:private tags:read");

  for (const [repository, tag] of [
    [1, "Reading"],
    [99, "No such tag"],
  ] as const) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await changeTagsError(
      app,
      reader,
      "assign_tags",
      repository,
      [tag]
    );

    assert.equal(code, "permission_required");
  }

  assert.deepEqual(await tagsOn(rpc, 1), []);
});
