import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import {
  createdSchema,
  createTag,
  createTagError,
  errorSchema,
  manage,
  openActivity,
  requestTag,
  startTagWorker,
} from "./fixtures/agent-tags.ts";
import {
  callMcp,
  callTool,
  eventually,
  resultOf,
  setAgentOptions,
} from "./fixtures/mcp-client.ts";

void test("an agent creates a tag that the owner sees in the library", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t, { writes: true });
  const { connect, rpc } = await alice(starred(1, "acme/rocket"));
  const token = await connect(manage);

  const { tag } = await createTag(app, token, "  Front End  ");

  assert.equal(tag.name, "Front End");
  assert.deepEqual(await rpc.tags.list(), [tag]);

  // Names belong to one library.
  const other = await bob();
  assert.deepEqual(await other.rpc.tags.list(), []);
  await createTag(app, await other.connect(manage), "front end");
});

void test("tag names follow the same rules as on the web", async (t) => {
  const { app, alice } = await startLibraryWorker(t, { writes: true });
  const { connect, rpc } = await alice();
  const token = await connect(manage);

  for (const name of ["", "   ", "x".repeat(51)]) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await createTagError(app, token, name);
    assert.equal(code, "invalid_input", JSON.stringify(name));
  }

  const { isError, body } = await callTool(app, token, "create_tag", {
    name: "No key",
  });

  assert.equal(isError, true);
  assert.equal(errorSchema.parse(body).error.code, "invalid_input");

  const longest = await createTag(app, token, ` ${"x".repeat(50)} `);
  const existing = await rpc.tags.create({ name: "Frontend" });

  for (const name of ["Frontend", " frontend "]) {
    assert.partialDeepStrictEqual(
      // oxlint-disable-next-line no-await-in-loop
      await createTagError(app, token, name),
      { code: "tag_exists", tag: existing }
    );
  }

  assert.deepEqual(await rpc.tags.list(), [existing, longest.tag]);
});

void test("only a connection that manages tags can create them", async (t) => {
  const { app, alice } = await startLibraryWorker(t, { writes: true });
  const { connect, rpc } = await alice();
  await rpc.tags.create({ name: "Secret plans" });

  await Promise.all(
    ["stars:read", "stars:read stars:read:private tags:read"].map(
      async (scope) => {
        const token = await connect(scope);
        const denied = await createTagError(app, token, "Reading");
        assert.equal(denied.code, "insufficient_permission");
        // The answer never depends on which tags exist.
        assert.deepEqual(
          await createTagError(app, token, "Secret plans"),
          denied
        );
      }
    )
  );

  const tags = await rpc.tags.list();
  assert.deepEqual(
    tags.map(({ name }) => name),
    ["Secret plans"]
  );
});

void test("a retry returns the first result and changes nothing", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const token = await connect(manage);
  const key = randomUUID();

  const first = await createTag(app, token, "Reading", key);
  assert.deepEqual(await createTag(app, token, "Reading", key), first);
  assert.deepEqual(await createTag(app, token, " Reading ", key), first);
  assert.equal(await page.countChanges(), 1);

  // The owner's later edits do not turn a retry into another change.
  await rpc.tags.rename({ tagId: first.tag.id, name: "Books" });
  assert.deepEqual(await createTag(app, token, "Reading", key), first);
  await rpc.tags.delete({ tagId: first.tag.id });
  assert.deepEqual(await createTag(app, token, "Reading", key), first);
  assert.deepEqual(await rpc.tags.list(), []);

  for (const name of ["Later", "reading"]) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await createTagError(app, token, name, key);
    assert.equal(code, "idempotency_key_reused");
  }

  // Keys belong to one connection.
  const other = await createTag(app, await connect(manage), "Later", key);
  assert.deepEqual(await rpc.tags.list(), [other.tag]);
  assert.equal(await page.countChanges(), 2);
});

void test("a failed request leaves its key free", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const token = await connect(manage);
  const key = randomUUID();
  const existing = await rpc.tags.create({ name: "Reading" });

  const { code } = await createTagError(app, token, "reading", key);
  assert.equal(code, "tag_exists");
  assert.deepEqual(await page.changes(), []);

  await rpc.tags.delete({ tagId: existing.id });
  await createTag(app, token, "reading", key);
  assert.equal(await page.countChanges(), 1);
});

void test("retries that arrive together create one tag", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const token = await connect(manage);
  const key = randomUUID();

  const results = await Promise.all(
    Array.from(
      { length: 8 },
      async () => await createTag(app, token, "Reading", key)
    )
  );

  assert.equal(
    new Set(results.map((result) => JSON.stringify(result))).size,
    1
  );
  assert.deepEqual(await rpc.tags.list(), [results[0].tag]);
  assert.equal(await page.countChanges(), 1);
});

void test("agents that create the same name together get one tag", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const tokens = [await connect(manage), await connect(manage)];

  const answers = await Promise.all(
    ["Reading", "reading", "READING", "ReadIng"].map(
      async (name, index) => await requestTag(app, tokens[index % 2], name)
    )
  );

  const created = answers.filter(({ isError }) => !isError);
  assert.equal(created.length, 1);
  const { tag } = createdSchema.parse(created[0].body);

  for (const { isError, body } of answers) {
    if (isError) {
      assert.partialDeepStrictEqual(errorSchema.parse(body).error, {
        code: "tag_exists",
        tag,
      });
    }
  }

  assert.deepEqual(await rpc.tags.list(), [tag]);
  assert.equal(await page.countChanges(), 1);
});

void test("a change that fails halfway leaves nothing behind", async (t) => {
  const logs: string[] = [];

  const { app, alice } = await startLibraryWorker(t, {
    writes: true,
    onLog: (message) => {
      logs.push(message);
    },
  });

  const { connect, rpc } = await alice();
  const page = await openActivity(app);
  const token = await connect(manage);
  const key = randomUUID();
  const db = await app.getD1Database("DB");
  logs.length = 0;
  await db.exec("ALTER TABLE agent_change_tag RENAME COLUMN effect TO moved");

  assert.deepEqual(await createTagError(app, token, "Synthetic secret", key), {
    code: "internal_error",
    message: "Hoshino could not complete this request. Try again later.",
  });
  assert.deepEqual(await rpc.tags.list(), []);

  await db.exec("ALTER TABLE agent_change_tag RENAME COLUMN moved TO effect");
  assert.deepEqual(await page.changes(), []);

  // The key was not used up either.
  const { tag } = await createTag(app, token, "Synthetic secret", key);
  assert.deepEqual(await rpc.tags.list(), [tag]);

  await createTagError(app, token, "Synthetic secret");
  await createTagError(app, token, "Another secret", key);

  // The complete log: no names, keys, tokens or database errors.
  const accepted =
    "{ event: 'mcp_request', budget: 'read', outcome: 'accepted' }";

  await eventually(() => {
    assert.deepEqual(logs, [
      accepted,
      "{ event: 'mcp_tool_failure', tool: 'create_tag', error: 'Error' }",
      accepted,
      accepted,
      accepted,
    ]);
  });
});

void test("agents cannot create tags while writes are off", async (t) => {
  const { app, connect, rpc } = await startTagWorker(t);
  const token = await connect(manage);
  const { tools } = await resultOf(await callMcp(app, token));
  assert.match(JSON.stringify(tools), /"create_tag"/u);

  await setAgentOptions(app);

  const { tools: remaining } = await resultOf(await callMcp(app, token));
  assert.doesNotMatch(JSON.stringify(remaining), /"create_tag"/u);

  const response = await callMcp(app, token, {
    tool: {
      name: "create_tag",
      arguments: { name: "Reading", idempotencyKey: randomUUID() },
    },
  });

  await response.text();
  assert.deepEqual(await rpc.tags.list(), []);
});
