import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { applyTags } from "./fixtures/agent-assignments.ts";
import { starred } from "./fixtures/agent-library.ts";
import {
  createTag,
  createTagError,
  errorStatus,
  manage,
  openActivity,
  startTagWorker,
} from "./fixtures/agent-tags.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { githubCode, secondGithub } from "./fixtures/github-oauth.ts";
import {
  approve,
  callMcp,
  days,
  eventually,
  passTime,
  post,
  registerClient,
  renew,
  setAgentOptions,
  tokensOf,
} from "./fixtures/mcp-client.ts";

void test("the owner sees what each connection changed", async (t) => {
  const { app, bob, connect, page } = await startTagWorker(t);
  const before = Date.now();
  const token = await connect(manage);
  const first = await createTag(app, token, "Reading");
  const second = await createTag(app, token, "Later");

  const changes = await page.changes();

  assert.deepEqual(
    changes.map(({ id, clientName, operation, tags, undoneAt }) => ({
      id,
      clientName,
      operation,
      tags,
      undoneAt,
    })),
    [second, first].map(({ operationId, tag }) => ({
      id: operationId,
      clientName: "Test agent",
      operation: "create_tag",
      tags: [tag],
      undoneAt: null,
    }))
  );

  const [connection] = await page.rpc.connections.list({
    sessionId: page.sessionId,
  });

  for (const { changedAt, connectedAt } of changes) {
    assert.ok(
      changedAt.getTime() >= before && changedAt.getTime() <= Date.now()
    );
    assert.deepEqual(connectedAt, connection.connectedAt);
  }

  // Nobody else can see or undo it, and neither can an outdated page.
  await bob();
  const other = await openActivity(app, githubCode(secondGithub));
  assert.deepEqual(await other.changes(), []);
  assert.equal(await errorStatus(other.undo(first.operationId)), 404);

  const { sessionId } = page;
  const changeId = first.operationId;
  const { connections } = other.rpc;
  assert.equal(await errorStatus(connections.activity({ sessionId })), 403);
  assert.equal(
    await errorStatus(connections.undo({ sessionId, changeId })),
    403
  );

  const tags = await page.rpc.tags.list();
  assert.equal(tags.length, 2);
});

void test("long histories load in pages without gaps", async (t) => {
  const { app, connect, page } = await startTagWorker(t);
  const token = await connect(manage);
  const names = Array.from({ length: 53 }, (_, index) => `Tag ${index}`);

  for (let index = 0; index < names.length; index += 10) {
    // oxlint-disable-next-line no-await-in-loop -- Some share a millisecond.
    await Promise.all(
      names
        .slice(index, index + 10)
        .map(async (name) => await createTag(app, token, name))
    );
  }

  const { sessionId } = page;
  const first = await page.rpc.connections.activity({ sessionId });
  assert.equal(first.changes.length, 50);
  assert.ok(first.nextCursor);

  const second = await page.rpc.connections.activity({
    sessionId,
    cursor: first.nextCursor,
  });

  assert.equal(second.nextCursor, null);
  assert.deepEqual(
    [...first.changes, ...second.changes]
      .flatMap(({ tags }) => tags.map(({ name }) => name))
      .toSorted(),
    names.toSorted()
  );
});

void test("undo removes a tag that is unchanged and unused", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket")
  );

  const token = await connect(manage);
  const key = randomUUID();
  const made = await createTag(app, token, "Reading", key);
  const kept = await createTag(app, token, "Later");

  // Used once, but not anymore.
  const assignment = { githubRepoId: 1, tagId: made.tag.id };
  await rpc.tags.assign(assignment);
  await rpc.tags.unassign(assignment);

  assert.deepEqual(await page.undo(made.operationId), {
    status: "undone",
    reversed: 0,
    skipped: 0,
  });
  assert.deepEqual(await rpc.tags.list(), [kept.tag]);

  const changes = await page.changes();
  const undone = changes.find(({ id }) => id === made.operationId);

  assert.ok(undone?.undoneAt);

  // Another tab can ask again, and the agent's retry does not bring it back.
  assert.deepEqual(await page.undo(made.operationId), {
    status: "undone",
    reversed: 0,
    skipped: 0,
  });
  assert.deepEqual(await createTag(app, token, "Reading", key), made);
  assert.deepEqual(await rpc.tags.list(), [kept.tag]);
});

void test("undo keeps a tag that is used anywhere in the library", async (t) => {
  const secret = { private: true, visibility: "private" };
  const open = starred(1, "acme/open");

  const { app, connect, rpc, star, page } = await startTagWorker(
    t,
    open,
    starred(2, "acme/secret", secret),
    starred(3, "acme/unstarred")
  );

  // This agent sees neither the private nor the inactive repository.
  const token = await connect(manage);
  const { tag, operationId } = await createTag(app, token, "Reading");
  await rpc.tags.assign({ githubRepoId: 2, tagId: tag.id });
  await rpc.tags.assign({ githubRepoId: 3, tagId: tag.id });
  star(open, starred(2, "acme/secret", secret));
  await syncAfterCooldown(rpc);

  assert.deepEqual(await page.undo(operationId), {
    status: "conflict",
    reason: "in_use",
    repositories: 2,
  });

  await rpc.tags.unassign({ githubRepoId: 2, tagId: tag.id });
  assert.deepEqual(await page.undo(operationId), {
    status: "conflict",
    reason: "in_use",
    repositories: 1,
  });
  assert.deepEqual(await rpc.tags.list(), [tag]);

  // A conflict changes nothing, so the owner can resolve it and undo.
  await rpc.tags.unassign({ githubRepoId: 3, tagId: tag.id });
  assert.deepEqual(await page.undo(operationId), {
    status: "undone",
    reversed: 0,
    skipped: 0,
  });
  assert.deepEqual(await rpc.tags.list(), []);
});

void test("undo keeps a tag someone changed or recreated", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const token = await connect(manage);
  const renamed = await createTag(app, token, "Reading");
  const replaced = await createTag(app, token, "Later");

  // Back to the same name, but the owner has edited it since.
  await rpc.tags.rename({ tagId: renamed.tag.id, name: "Books" });
  await rpc.tags.rename({ tagId: renamed.tag.id, name: "Reading" });
  assert.deepEqual(await page.undo(renamed.operationId), {
    status: "conflict",
    reason: "changed",
  });

  await rpc.tags.delete({ tagId: replaced.tag.id });
  const recreated = await rpc.tags.create({ name: "Later" });
  assert.deepEqual(await page.undo(replaced.operationId), {
    status: "conflict",
    reason: "deleted",
  });

  assert.deepEqual(await rpc.tags.list(), [recreated, renamed.tag]);

  const changes = await page.changes();
  assert.ok(changes.every(({ undoneAt }) => undoneAt === null));
});

void test("history and undo outlast the connection and the write switch", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const token = await connect(manage);
  const key = randomUUID();
  const { operationId } = await createTag(app, token, "Reading", key);
  const before = await page.changes();
  const { sessionId } = page;
  const [{ id }] = await page.rpc.connections.list({ sessionId });

  await page.rpc.connections.revoke({ sessionId, connectionId: id });

  const refused = await callMcp(app, token, {
    tool: {
      name: "create_tag",
      arguments: { name: "Reading", idempotencyKey: key },
    },
  });

  await refused.text();
  assert.equal(refused.status, 401);
  assert.deepEqual(await page.changes(), before);

  await setAgentOptions(app);
  assert.deepEqual(await page.undo(operationId), {
    status: "undone",
    reversed: 0,
    skipped: 0,
  });
  assert.deepEqual(await rpc.tags.list(), []);
});

void test("a write that races its revocation happens completely or not at all", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const token = await connect(manage);
  const { sessionId } = page;
  const [{ id }] = await page.rpc.connections.list({ sessionId });

  const calls = Array.from({ length: 12 }, async (_, index) => {
    const response = await callMcp(app, token, {
      tool: {
        name: "create_tag",
        arguments: { name: `Tag ${index}`, idempotencyKey: randomUUID() },
      },
    });

    await response.text();
  });

  await page.rpc.connections.revoke({ sessionId, connectionId: id });
  await Promise.all(calls);

  const tags = await rpc.tags.list();
  const changes = await page.changes();
  assert.deepEqual(
    changes.flatMap((change) => change.tags.map((tag) => tag.id)).toSorted(),
    tags.map((tag) => tag.id).toSorted()
  );
});

void test("history ends 30 days after the change", async (t) => {
  const { app, rpc, page } = await startTagWorker(t);
  const clientId = await registerClient(app);
  const tokens = await approve(app, clientId, page.cookie, manage);
  const key = randomUUID();
  const old = await createTag(app, tokens.access_token, "Reading", key);
  const { sessionId } = page;

  await passTime(app, days(30) - 60);
  assert.equal(await page.countChanges(), 1);

  const renewed = await tokensOf(
    await renew(app, clientId, tokens.refresh_token)
  );

  const { access_token: token } = renewed;
  assert.deepEqual(await createTag(app, token, "Reading", key), old);
  const recent = await createTag(app, token, "Later");

  // Revoking changes nothing about when history ends.
  await passTime(app, 61);
  const changes = await page.changes();
  assert.deepEqual(
    changes.map(({ id }) => id),
    [recent.operationId]
  );
  assert.equal(await errorStatus(page.undo(old.operationId)), 404);
  assert.deepEqual(await rpc.tags.list(), [recent.tag, old.tag]);

  // The expired key is free again and no longer answers for the old change.
  const { code } = await createTagError(app, token, "Reading", key);
  assert.equal(code, "tag_exists");
  await createTag(app, token, "Now", key);

  const [{ id }] = await page.rpc.connections.list({ sessionId });
  await page.rpc.connections.revoke({ sessionId, connectionId: id });
  await passTime(app, days(30));
  assert.deepEqual(await page.changes(), []);
});

void test("expired records are erased without a scheduled job", async (t) => {
  const { app, connect, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket")
  );

  const earlier = await connect(manage);
  await createTag(app, earlier, "Reading");
  await applyTags(app, earlier, "assign_tags", 1, ["Reading"]);
  await passTime(app, days(31));

  const token = await connect(manage);
  const recent = await createTag(app, token, "Later");
  const added = await applyTags(app, token, "assign_tags", 1, ["Later"]);
  // A new Worker instance has not cleaned up yet. Opening Activity does.
  await setAgentOptions(app, { writes: true });
  await page.changes();

  const db = await app.getD1Database("DB");
  // Erased data cannot be seen from outside, so look at what is stored.
  await eventually(async () => {
    const counts = await db.batch(
      [
        "agent_change",
        "agent_change_tag",
        "agent_change_assignment",
        "agent_write_receipt",
      ].map((table) => db.prepare(`SELECT count(*) AS count FROM ${table}`))
    );

    assert.deepEqual(
      counts.map(({ results }) => results),
      [2, 2, 1, 2].map((count) => [{ count }])
    );
  });

  const changes = await page.changes();
  assert.deepEqual(
    changes.map(({ id }) => id),
    [added, recent.operationId]
  );
});

void test("deleting the account erases its history at once", async (t) => {
  const { app, bob, connect, page } = await startTagWorker(
    t,
    starred(1, "acme/rocket")
  );

  const token = await connect(manage);
  const { operationId } = await createTag(app, token, "Reading");
  await applyTags(app, token, "assign_tags", 1, ["Reading"]);
  const other = await bob();
  await createTag(app, await other.connect(manage), "Kept");

  const { cookie, sessionId } = page;
  const deleted = await post(app, "/delete-account", { sessionId }, cookie);
  assert.equal(deleted.status, 200, await deleted.text());

  const refused = await callMcp(app, token);
  await refused.text();
  assert.equal(refused.status, 401);

  const again = await openActivity(app);
  assert.deepEqual(await again.changes(), []);
  assert.equal(await errorStatus(again.undo(operationId)), 404);

  const kept = await openActivity(app, githubCode(secondGithub));
  assert.equal(await kept.countChanges(), 1);

  const db = await app.getD1Database("DB");

  const [tags, assignments] = await db.batch([
    db.prepare("SELECT name FROM agent_change_tag"),
    db.prepare("SELECT star_id FROM agent_change_assignment"),
  ]);

  assert.deepEqual(tags.results, [{ name: "Kept" }]);
  assert.deepEqual(assignments.results, []);
});
