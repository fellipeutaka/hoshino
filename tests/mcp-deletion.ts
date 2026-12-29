import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { TestContext } from "node:test";

import {
  confirmationsOf,
  deletionError,
  requestDeletion,
  requestRename,
  statusOf,
} from "./fixtures/agent-confirmations.ts";
import { starred } from "./fixtures/agent-library.ts";
import {
  errorStatus,
  manage,
  openActivity,
  startTagWorker,
} from "./fixtures/agent-tags.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { githubCode, secondGithub } from "./fixtures/github-oauth.ts";
import {
  approve as connectAgain,
  passTime,
  registerClient,
} from "./fixtures/mcp-client.ts";

const open = starred(1, "acme/open");

const secret = starred(2, "acme/secret", {
  private: true,
  visibility: "private",
});

const unstarred = starred(3, "acme/unstarred");

/**
 * An agent without access to private repositories, and the tag Reading on a
 * public, a private and an inactive one.
 */
async function startTagged(t: TestContext) {
  const worker = await startTagWorker(t, open, secret, unstarred);
  const { app, connect, rpc, star, page } = worker;
  const clientId = await registerClient(app);
  const token = await connect(manage, clientId);
  const tag = await rpc.tags.create({ name: "Reading" });

  for (const githubRepoId of [1, 2, 3]) {
    // oxlint-disable-next-line no-await-in-loop
    await rpc.tags.assign({ githubRepoId, tagId: tag.id });
  }

  star(open, secret);
  await syncAfterCooldown(rpc);
  const owner = confirmationsOf(page);

  async function request() {
    const { confirmationId: id } = await requestDeletion(app, token, tag.id);

    return {
      id,
      open: async () => await owner.open(id),
      approve: async () => await owner.approve(id),
      decline: async () => await owner.decline(id),
      status: async () => {
        const { status } = await statusOf(app, token, id);

        return status;
      },
    };
  }

  /** The active repositories and the names of their tags. */
  async function tagged() {
    const { items } = await rpc.stars.list({});

    return items.map(({ fullName, tags }) => [
      fullName,
      tags.map(({ name }) => name).join(","),
    ]);
  }

  return {
    ...worker,
    clientId,
    token,
    tag,
    request,
    tagged,
    /** Check that the tag, its assignments and the history are untouched. */
    assertUntouched: async () => {
      assert.deepEqual(await rpc.tags.list(), [tag]);
      assert.deepEqual(await tagged(), [
        ["acme/secret", "Reading"],
        ["acme/open", "Reading"],
      ]);
      assert.deepEqual(await page.changes(), []);
    },
  };
}

void test("a deletion waits until the owner has seen every repository and approves", async (t) => {
  const { app, rpc, page, token, tag, request, tagged } = await startTagged(t);
  const other = await rpc.tags.create({ name: "Later" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: other.id });
  const pending = await request();

  assert.partialDeepStrictEqual(await pending.open(), {
    operation: "delete_tag",
    clientName: "Test agent",
    tag,
    newName: null,
    status: "pending",
    problem: null,
    repositories: [
      { fullName: "acme/open", visibility: "public", isActive: true },
      { fullName: "acme/secret", visibility: "private", isActive: true },
      { fullName: "acme/unstarred", visibility: "public", isActive: false },
    ],
  });
  assert.deepEqual(await rpc.tags.list(), [other, tag]);
  assert.deepEqual(await page.changes(), []);
  assert.equal(await pending.status(), "pending_confirmation");

  assert.partialDeepStrictEqual(await pending.approve(), {
    status: "approved",
    repositories: [],
  });
  assert.deepEqual(await rpc.tags.list(), [other]);
  assert.deepEqual(await tagged(), [
    ["acme/secret", ""],
    ["acme/open", "Later"],
  ]);

  const [change, ...rest] = await page.changes();
  assert.deepEqual(rest, []);
  assert.partialDeepStrictEqual(change, {
    clientName: "Test agent",
    operation: "delete_tag",
    tags: [tag],
    repositories: { count: 3 },
    undoneAt: null,
  });

  // The agent learns that it happened, not what it affected.
  const { expiresAt, ...status } = await statusOf(app, token, pending.id);
  assert.ok(expiresAt);
  assert.deepEqual(status, {
    status: "approved",
    confirmationId: pending.id,
    operationId: change.id,
  });
});

void test("retries and repeated answers delete a tag once", async (t) => {
  const { app, rpc, page, token, tag } = await startTagged(t);
  const owner = confirmationsOf(page);
  const key = randomUUID();
  const args = [app, token, "reading", key] as const;

  const [first, ...copies] = await Promise.all(
    Array.from({ length: 5 }, async () => await requestDeletion(...args))
  );

  for (const copy of copies) {
    assert.deepEqual(copy, first);
  }

  const answers = await Promise.all(
    Array.from(
      { length: 5 },
      async () => await owner.approve(first.confirmationId)
    )
  );

  assert.ok(answers.every(({ status }) => status === "approved"));
  assert.partialDeepStrictEqual(await owner.decline(first.confirmationId), {
    status: "approved",
  });

  // The tag is gone, but this is still the same request.
  assert.deepEqual(await requestDeletion(...args), first);
  assert.partialDeepStrictEqual(await deletionError(app, token, tag.id), {
    code: "tag_not_found",
    unknownTags: [tag.id],
  });

  // An old link does not delete a tag that has the name now.
  const recreated = await rpc.tags.create({ name: "Reading" });
  await owner.approve(first.confirmationId);
  assert.deepEqual(await rpc.tags.list(), [recreated]);
  assert.equal(await page.countChanges(), 1);
});

void test("only a connection that manages tags can ask, about the user's own tags", async (t) => {
  const { app, bob, connect, token, tag, assertUntouched } =
    await startTagged(t);

  const { rpc: bobRpc } = await bob();
  const bobTag = await bobRpc.tags.create({ name: "Hidden" });

  assert.partialDeepStrictEqual(await deletionError(app, token, bobTag.id), {
    code: "tag_not_found",
  });

  const reader = await connect("stars:read tags:read");
  assert.partialDeepStrictEqual(await deletionError(app, reader, tag.id), {
    code: "permission_required",
  });
  await assertUntouched();
});

void test("a deletion the owner declined or did not answer in time changes nothing", async (t) => {
  const { app, request, assertUntouched } = await startTagged(t);
  const refused = await request();

  assert.partialDeepStrictEqual(await refused.decline(), {
    status: "declined",
  });
  assert.partialDeepStrictEqual(await refused.approve(), {
    status: "declined",
  });
  assert.equal(await refused.status(), "declined");

  const late = await request();
  await passTime(app, 15 * 60);
  assert.partialDeepStrictEqual(await late.approve(), {
    status: "expired",
    repositories: [],
  });
  await assertUntouched();
});

void test("a deletion is refused when it would affect other repositories than the owner saw", async (t) => {
  const { rpc, tag, request, assertUntouched } = await startTagged(t);
  const link = { githubRepoId: 2, tagId: tag.id };

  const outdated = await request();
  await rpc.tags.unassign(link);
  assert.partialDeepStrictEqual(await outdated.approve(), {
    status: "pending",
    problem: "changed",
  });

  // The same number of repositories, but not the same ones.
  const swapped = await request();
  await rpc.tags.unassign({ githubRepoId: 1, tagId: tag.id });
  await rpc.tags.assign(link);
  assert.partialDeepStrictEqual(await swapped.approve(), {
    status: "pending",
    problem: "changed",
  });
  assert.equal(await swapped.status(), "pending_confirmation");

  await rpc.tags.assign({ githubRepoId: 1, tagId: tag.id });
  assert.partialDeepStrictEqual(await outdated.approve(), {
    problem: "changed",
  });
  const renamed = await request();
  await rpc.tags.rename({ tagId: tag.id, name: "Papers" });
  await rpc.tags.rename({ tagId: tag.id, name: "Reading" });
  assert.partialDeepStrictEqual(await renamed.approve(), {
    status: "pending",
    problem: "changed",
  });
  await assertUntouched();
});

void test("another account, a revoked connection or a withdrawn permission cannot delete a tag", async (t) => {
  const { app, bob, page, clientId, request, assertUntouched } =
    await startTagged(t);

  const pending = await request();
  await bob();
  const work = await openActivity(app, githubCode(secondGithub));
  assert.equal(
    await errorStatus(confirmationsOf(work).approve(pending.id)),
    404
  );

  await connectAgain(app, clientId, page.cookie, "stars:read tags:read");
  assert.partialDeepStrictEqual(await pending.approve(), {
    status: "pending",
    problem: "not_permitted",
  });

  const { sessionId } = page;
  const [{ id }] = await page.rpc.connections.list({ sessionId });
  await page.rpc.connections.revoke({ sessionId, connectionId: id });
  assert.equal(await errorStatus(pending.approve()), 404);
  await assertUntouched();
});

void test("a tag the owner deleted meanwhile leaves nothing to approve", async (t) => {
  const { app, rpc, page, token, tag, request } = await startTagged(t);
  const deletion = await request();
  const rename = await requestRename(app, token, tag.id, "Books");

  await rpc.tags.delete({ tagId: tag.id });
  const recreated = await rpc.tags.create({ name: "Reading" });

  assert.partialDeepStrictEqual(await deletion.approve(), {
    status: "pending",
    problem: "deleted",
    repositories: [],
  });
  assert.partialDeepStrictEqual(
    await confirmationsOf(page).approve(rename.confirmationId),
    { status: "pending", problem: "deleted" }
  );
  assert.deepEqual(await rpc.tags.list(), [recreated]);
  assert.deepEqual(await page.changes(), []);

  // The agent hears the same as about any other request without an answer.
  assert.equal(await deletion.status(), "pending_confirmation");
  assert.partialDeepStrictEqual(await deletion.decline(), {
    status: "declined",
    problem: null,
  });
});

void test("one deletion ends the other requests about that tag", async (t) => {
  const { page, request } = await startTagged(t);
  const [first, second] = [await request(), await request()];
  await first.approve();

  assert.partialDeepStrictEqual(await second.approve(), {
    status: "pending",
    problem: "deleted",
  });
  assert.equal(await page.countChanges(), 1);
});

void test("a deletion that races the owner's own edit happens completely or not at all", async (t) => {
  const { app, rpc, page, token } = await startTagged(t);
  const owner = confirmationsOf(page);
  let changes = 0;

  for (let round = 0; round < 8; round += 1) {
    /* oxlint-disable no-await-in-loop -- Each round races one approval. */
    const [current] = await rpc.tags.list();
    const tag = current ?? (await rpc.tags.create({ name: "Reading" }));
    const link = { githubRepoId: 1, tagId: tag.id };
    await rpc.tags.unassign(link).catch(() => null);
    const { confirmationId } = await requestDeletion(app, token, tag.id);

    const [answer] = await Promise.all([
      owner.approve(confirmationId),
      round % 2 === 0
        ? rpc.tags.assign(link).catch(() => null)
        : rpc.tags.delete({ tagId: tag.id }).catch(() => null),
    ]);

    const isApproved = answer.status === "approved";
    const tags = await rpc.tags.list();
    // Without the approval, the owner's edit came first.
    assert.equal(tags.length, isApproved || round % 2 === 1 ? 0 : 1);
    changes += Number(isApproved);
    assert.equal(await page.countChanges(), changes);
    /* oxlint-enable no-await-in-loop */
  }
});

void test("a deletion that fails halfway changes nothing and can be repeated", async (t) => {
  const { app, rpc, request, assertUntouched } = await startTagged(t);
  const pending = await request();
  const db = await app.getD1Database("DB");
  const table = "ALTER TABLE agent_change_assignment RENAME COLUMN";
  await db.exec(`${table} linked_by TO moved`);
  assert.equal(await errorStatus(pending.approve()), 500);
  await db.exec(`${table} moved TO linked_by`);

  await assertUntouched();
  assert.partialDeepStrictEqual(await pending.approve(), {
    status: "approved",
  });
  assert.deepEqual(await rpc.tags.list(), []);
});
