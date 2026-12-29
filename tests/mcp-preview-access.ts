import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import {
  changeBatchError,
  previewBatch,
  requestBatch,
  taggedLibrary,
} from "./fixtures/agent-assignments.ts";
import { starred } from "./fixtures/agent-library.ts";
import { startPreviews } from "./fixtures/agent-previews.ts";
import { manage } from "./fixtures/agent-tags.ts";
import {
  approve as connectAgain,
  callMcp,
  callTool,
  passTime,
  post,
} from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

const secret = { private: true, visibility: "private" };

const minutes = (count: number) => count * 60;

void test("a preview can be applied for five minutes", async (t) => {
  const { app, rpc, token, page, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket")
  );

  const selection = { repositories: [1], tags: ["Reading"] };
  const early = await preview(selection);
  await passTime(app, 10);
  const late = await preview(selection);
  await passTime(app, minutes(5) - 10);

  const { code } = await changeBatchError(app, token, "assign_tags", {
    previewId: early.id,
  });

  assert.equal(code, "preview_not_found");
  assert.deepEqual(await taggedLibrary(rpc), { "acme/rocket": [] });
  assert.deepEqual(await page.changes(), []);
  assert.partialDeepStrictEqual(await late.apply(), { changed: 1 });
  assert.equal(await page.countChanges(), 1);
});

void test("nobody else can use a preview or learn that it exists", async (t) => {
  const { app, bob, connect, rpc, page, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket")
  );

  const mine = await preview({ repositories: [1], tags: ["Reading"] });
  const sameOwner = await connect(manage);
  const other = await bob(starred(1, "acme/rocket"));
  const stranger = await other.connect(manage);

  const missing = await changeBatchError(app, sameOwner, "assign_tags", {
    previewId: randomUUID(),
  });

  assert.equal(missing.code, "preview_not_found");

  for (const token of [sameOwner, stranger]) {
    assert.deepEqual(
      // oxlint-disable-next-line no-await-in-loop
      await changeBatchError(app, token, "assign_tags", { previewId: mine.id }),
      missing
    );
  }

  assert.deepEqual(await page.changes(), []);
  assert.deepEqual(await taggedLibrary(rpc), { "acme/rocket": [] });
  // The attempts did not use it up.
  assert.partialDeepStrictEqual(await mine.apply(), { changed: 1 });
});

void test("a preview works only with the tool that made it", async (t) => {
  const { app, rpc, token, reading, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket")
  );

  await rpc.tags.assign({ githubRepoId: 1, tagId: reading.id });

  const removal = await preview(
    { repositories: [1], tags: ["Reading"] },
    "unassign_tags"
  );

  const { code } = await changeBatchError(app, token, "assign_tags", {
    previewId: removal.id,
  });

  assert.equal(code, "preview_not_found");
  assert.partialDeepStrictEqual(await removal.apply(), { changed: 1 });
  assert.deepEqual(await taggedLibrary(rpc), { "acme/rocket": [] });
});

void test("a preview is applied once, however many requests arrive together", async (t) => {
  const { app, rpc, token, page, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket")
  );

  const { id: previewId } = await preview({
    repositories: [1],
    tags: ["Fresh"],
    createMissingTags: true,
  });

  const key = randomUUID();

  const answers = await Promise.all(
    [key, key, key, randomUUID(), randomUUID()].map(
      async (idempotencyKey) =>
        await requestBatch(
          app,
          token,
          "assign_tags",
          { previewId },
          idempotencyKey
        )
    )
  );

  const applied = answers.filter(({ isError }) => !isError);
  assert.ok(applied.length === 1 || applied.length === 3);

  for (const { body } of applied) {
    assert.deepEqual(body, applied[0].body);
  }

  for (const { isError, body } of answers) {
    if (isError) {
      assert.partialDeepStrictEqual(body, {
        error: { code: "preview_not_found" },
      });
    }
  }

  assert.equal(await page.countChanges(), 1);
  assert.deepEqual(await taggedLibrary(rpc), { "acme/rocket": ["Fresh"] });
});

void test("permissions are checked again when a preview is applied", async (t) => {
  const { app, rpc, page, clientId } = await startPreviews(
    t,
    starred(1, "acme/rocket"),
    starred(2, "vault/plans", secret)
  );

  const reconnect = async (scope: string) => {
    const tokens = await connectAgain(app, clientId, page.cookie, scope);

    return tokens.access_token;
  };

  const everything = await reconnect(`${manage} stars:read:private`);

  const { preview } = await previewBatch(app, everything, "assign_tags", {
    repositories: [1, 2],
    tags: ["Reading"],
  });

  const { preview: empty } = await previewBatch(
    app,
    everything,
    "assign_tags",
    {
      filters: { visibility: "private", ownerLogin: "absent" },
      tags: ["Reading"],
    }
  );

  const apply = { previewId: preview.id };

  const reader = await reconnect("stars:read stars:read:private tags:read");
  const refused = await changeBatchError(app, reader, "assign_tags", apply);
  assert.equal(refused.code, "permission_required");

  const publicOnly = await reconnect(manage);

  const { code, ...details } = await changeBatchError(
    app,
    publicOnly,
    "assign_tags",
    apply
  );

  assert.equal(code, "preview_outdated");
  assert.deepEqual(Object.keys(details), ["message"]);
  // Even an empty private filter needs private access.
  assert.deepEqual(
    await changeBatchError(app, publicOnly, "assign_tags", {
      previewId: empty.id,
    }),
    { code, ...details }
  );
  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": [],
    "vault/plans": [],
  });
  assert.deepEqual(await page.changes(), []);
});

void test("revoking a connection withdraws its previews", async (t) => {
  const { app, rpc, page, token, clientId, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket")
  );

  const { id: previewId } = await preview({
    repositories: [1],
    tags: ["Reading"],
  });

  const { sessionId } = page;
  const [connection] = await page.rpc.connections.list({ sessionId });
  await page.rpc.connections.revoke({ sessionId, connectionId: connection.id });

  const { status, body } = await callMcp(app, token, {
    tool: {
      name: "assign_tags",
      arguments: { previewId, idempotencyKey: randomUUID() },
    },
  });

  await body?.cancel();
  assert.equal(status, 401);

  // Connecting the same client again does not bring them back.
  const again = await connectAgain(app, clientId, page.cookie, manage);

  const { code } = await changeBatchError(
    app,
    again.access_token,
    "assign_tags",
    { previewId }
  );

  assert.equal(code, "preview_not_found");
  assert.deepEqual(await taggedLibrary(rpc), { "acme/rocket": [] });
});

void test("previews are erased once used, replaced after they expire or with the account", async (t) => {
  const { app, page, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket")
  );

  // Erased data cannot be seen from outside, so look at what is stored.
  const db = await app.getD1Database("DB");

  const stored = async () => {
    const { results } = await db
      .prepare("SELECT id FROM agent_preview")
      .all<{ id: string }>();

    return results.map(({ id }) => id);
  };

  const selection = { repositories: [1], tags: ["Reading"] };
  const used = await preview(selection);
  assert.deepEqual(await stored(), [used.id]);
  await used.apply();
  assert.deepEqual(await stored(), []);

  await preview(selection);
  await passTime(app, minutes(5));
  const last = await preview(selection);
  assert.deepEqual(await stored(), [last.id]);

  const { cookie, sessionId } = page;
  const deleted = await post(app, "/delete-account", { sessionId }, cookie);
  assert.equal(deleted.status, 200, await deleted.text());
  assert.deepEqual(await stored(), []);
});

void test("a preview is the only thing a request to apply it can name", async (t) => {
  const { app, rpc, token, preview } = await startPreviews(
    t,
    starred(1, "acme/rocket"),
    starred(2, "acme/lander")
  );

  const { id: previewId, apply } = await preview({
    repositories: [1],
    tags: ["Reading"],
  });

  const mixed: JsonObject[] = [
    { previewId, repositories: [2], tags: ["Reading"] },
    { previewId, filters: { untagged: true } },
    { previewId, tags: ["Reading"] },
    { previewId, dryRun: true },
  ];

  for (const request of mixed) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await changeBatchError(app, token, "assign_tags", request);
    assert.equal(code, "invalid_input", JSON.stringify(request));
  }

  // Only a dryRun works without a key.
  const { isError, body } = await callTool(app, token, "assign_tags", {
    repositories: [2],
    tags: ["Reading"],
  });

  assert.equal(isError, true);
  assert.partialDeepStrictEqual(body, { error: { code: "invalid_input" } });
  assert.partialDeepStrictEqual(await apply(), { matched: 1, changed: 1 });
  assert.deepEqual(await taggedLibrary(rpc), {
    "acme/rocket": ["Reading"],
    "acme/lander": [],
  });
});

void test("a preview refuses what the batch would refuse", async (t) => {
  const { app, token } = await startPreviews(t, starred(1, "acme/rocket"));

  const codeOf = async (selection: JsonObject) => {
    const { isError, body } = await callTool(app, token, "assign_tags", {
      ...selection,
      dryRun: true,
    });

    assert.equal(isError, true);

    return body.error;
  };

  assert.partialDeepStrictEqual(
    await codeOf({ repositories: [1, 99], tags: ["Reading"] }),
    { code: "not_found", unknownRepositories: [99] }
  );
  assert.partialDeepStrictEqual(
    await codeOf({ repositories: [1], tags: ["Fresh"] }),
    { code: "tag_not_found", unknownTags: ["Fresh"] }
  );
  assert.partialDeepStrictEqual(
    await codeOf({ filters: {}, tags: ["Reading"] }),
    { code: "invalid_input" }
  );
});
