import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";

import { applyTags } from "./fixtures/agent-assignments.ts";
import {
  confirmationsOf,
  renameError,
  requestRename,
  sendStatus,
  statusOf,
} from "./fixtures/agent-confirmations.ts";
import { starred } from "./fixtures/agent-library.ts";
import {
  errorSchema,
  errorStatus,
  manage,
  openActivity,
  startTagWorker,
} from "./fixtures/agent-tags.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { githubCode, secondGithub } from "./fixtures/github-oauth.ts";
import {
  approve as connectAgain,
  callMcp,
  eventually,
  passTime,
  post,
  registerClient,
  resultOf,
  setAgentOptions,
} from "./fixtures/mcp-client.ts";

const minutes = (count: number) => count * 60;

/** An agent that asked to rename the tag Reading to Books. */
async function startRequest(...args: Parameters<typeof startTagWorker>) {
  const worker = await startTagWorker(...args);
  const { app, connect, rpc, page } = worker;
  const clientId = await registerClient(app);
  const token = await connect(manage, clientId);
  const tag = await rpc.tags.create({ name: "Reading" });
  const { open, approve, decline } = confirmationsOf(page);

  async function request() {
    const { confirmationId: id } = await requestRename(
      app,
      token,
      tag.id,
      "Books"
    );

    return {
      id,
      open: async () => await open(id),
      approve: async () => await approve(id),
      decline: async () => await decline(id),
      status: async () => {
        const { status } = await statusOf(app, token, id);

        return status;
      },
    };
  }

  return {
    ...worker,
    clientId,
    token,
    tag,
    renamed: { id: tag.id, name: "Books" },
    request,
  };
}

void test("a rename waits until the owner approves it in Hoshino", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const confirmations = confirmationsOf(page);
  const token = await connect(manage);
  const tag = await rpc.tags.create({ name: "Reading" });
  const before = Date.now();

  const request = await requestRename(app, token, tag.id, "  Books ");

  const age = Date.parse(request.expiresAt) - before;
  assert.ok(age >= 15 * 60_000 && age < 16 * 60_000, `${age}`);

  // Opening the link shows the request and changes nothing.
  const document = await app.dispatchFetch(request.url, {
    headers: { cookie: page.cookie },
  });

  assert.equal(document.status, 200);
  assert.equal(document.headers.get("x-robots-tag"), "noindex");
  assert.match(document.headers.get("cache-control") ?? "", /no-store/u);
  assert.doesNotMatch(await document.text(), /Reading|Books|alice/u);

  assert.partialDeepStrictEqual(
    await confirmations.open(request.confirmationId),
    {
      operation: "rename_tag",
      clientName: "Test agent",
      tag,
      newName: "Books",
      status: "pending",
      problem: null,
      repositories: [],
    }
  );
  assert.deepEqual(await rpc.tags.list(), [tag]);
  assert.deepEqual(await page.changes(), []);
  assert.deepEqual(await statusOf(app, token, request.confirmationId), {
    status: "pending_confirmation",
    confirmationId: request.confirmationId,
    expiresAt: request.expiresAt,
  });

  const approved = await confirmations.approve(request.confirmationId);
  assert.equal(approved.status, "approved");
  assert.deepEqual(await rpc.tags.list(), [{ id: tag.id, name: "Books" }]);

  const [change] = await page.changes();
  assert.partialDeepStrictEqual(change, {
    clientName: "Test agent",
    operation: "rename_tag",
    tags: [{ id: tag.id, name: "Books", previousName: "Reading" }],
    undoneAt: null,
  });
  assert.deepEqual(await statusOf(app, token, request.confirmationId), {
    status: "approved",
    confirmationId: request.confirmationId,
    expiresAt: request.expiresAt,
    operationId: change.id,
  });
});

void test("a retry returns the same request, even after it was approved", async (t) => {
  const { app, connect, rpc, page } = await startTagWorker(t);
  const token = await connect(manage);
  const key = randomUUID();
  await rpc.tags.create({ name: "Reading" });
  const args = [app, token, "reading", "Books", key] as const;

  const [first, ...copies] = await Promise.all(
    Array.from({ length: 6 }, async () => await requestRename(...args))
  );

  for (const copy of copies) {
    assert.deepEqual(copy, first);
  }

  assert.partialDeepStrictEqual(
    await renameError(app, token, "reading", "Novels", key),
    { code: "idempotency_key_reused" }
  );

  await confirmationsOf(page).approve(first.confirmationId);
  // The old name no longer finds the tag, but this is still the same request.
  assert.deepEqual(await requestRename(...args), first);
  assert.partialDeepStrictEqual(
    await renameError(app, token, "reading", "Books"),
    { code: "tag_not_found", unknownTags: ["reading"] }
  );
  assert.equal(await page.countChanges(), 1);
});

void test("a rename that cannot work is refused before asking the owner", async (t) => {
  const { app, bob, connect, rpc, page } = await startTagWorker(t);
  const token = await connect(manage);
  const tag = await rpc.tags.create({ name: "Reading" });
  const other = await rpc.tags.create({ name: "Books" });
  const { rpc: bobRpc } = await bob();
  const bobTag = await bobRpc.tags.create({ name: "Hidden" });

  assert.partialDeepStrictEqual(
    await renameError(app, token, tag.id, " books "),
    { code: "tag_exists", tag: other }
  );
  assert.partialDeepStrictEqual(
    await renameError(app, token, bobTag.id, "Mine"),
    { code: "tag_not_found" }
  );

  for (const name of ["", "x".repeat(51), "Reading"]) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await renameError(app, token, tag.id, name);
    assert.equal(code, "invalid_input", JSON.stringify(name));
  }

  const reader = await connect("stars:read tags:read");
  assert.partialDeepStrictEqual(
    await renameError(app, reader, tag.id, "Novels"),
    { code: "permission_required" }
  );

  // Changing only the capitalization is a rename too.
  const { confirmationId } = await requestRename(
    app,
    token,
    "reading",
    "READING"
  );

  await confirmationsOf(page).approve(confirmationId);
  assert.deepEqual(await rpc.tags.list(), [
    other,
    { id: tag.id, name: "READING" },
  ]);
});

void test("only the owner sees the repositories an agent cannot", async (t) => {
  const open = starred(1, "acme/open");

  const secret = starred(2, "acme/secret", {
    private: true,
    visibility: "private",
  });

  const { app, rpc, star, tag, token, request, page } = await startRequest(
    t,
    open,
    secret,
    starred(3, "acme/unstarred")
  );

  const unused = await request();

  const hiddenFromAgent = [
    await sendStatus(app, token, unused.id),
    await unused.status(),
  ];

  for (const githubRepoId of [1, 2, 3]) {
    // oxlint-disable-next-line no-await-in-loop
    await rpc.tags.assign({ githubRepoId, tagId: tag.id });
  }

  star(open, secret);
  await syncAfterCooldown(rpc);

  const pending = await request();
  const { repositories, problem } = await pending.open();
  assert.equal(problem, null);
  assert.deepEqual(repositories, [
    {
      githubRepoId: 1,
      fullName: "acme/open",
      visibility: "public",
      isActive: true,
    },
    {
      githubRepoId: 2,
      fullName: "acme/secret",
      visibility: "private",
      isActive: true,
    },
    {
      githubRepoId: 3,
      fullName: "acme/unstarred",
      visibility: "public",
      isActive: false,
    },
  ]);

  // The first request is outdated now. The agent gets the same answer as before.
  assert.partialDeepStrictEqual(await unused.approve(), { problem: "changed" });
  assert.deepEqual(
    [await sendStatus(app, token, unused.id), await unused.status()],
    hiddenFromAgent
  );

  await pending.approve();
  const { body } = await sendStatus(app, token, pending.id);

  assert.deepEqual(Object.keys(body).toSorted(), [
    "confirmationId",
    "expiresAt",
    "operationId",
    "status",
  ]);
  await rpc.tags.unassign({ githubRepoId: 2, tagId: tag.id });
  const [change] = await page.changes();
  assert.equal(change.repositories.count, 3);

  const details = await page.rpc.connections.changedRepositories({
    sessionId: page.sessionId,
    changeId: change.id,
  });

  assert.deepEqual(
    details.repositories.map(({ fullName }) => fullName).toSorted(),
    ["acme/open", "acme/secret", "acme/unstarred"]
  );
  assert.deepEqual(await page.undo(change.id), {
    status: "undone",
    reversed: 0,
    skipped: 0,
  });
  const [current] = await rpc.tags.list();
  assert.deepEqual(current, tag);
  const { items } = await rpc.stars.list({});
  assert.deepEqual(
    items.find(({ githubRepoId }) => githubRepoId === 2)?.tags,
    []
  );
});

void test("a different set of repositories needs a new request, even with the same count", async (t) => {
  const { rpc, tag, renamed, request } = await startRequest(
    t,
    starred(1, "acme/one"),
    starred(2, "acme/two")
  );

  const [one, two] = [1, 2].map((githubRepoId) => ({
    githubRepoId,
    tagId: tag.id,
  }));

  await rpc.tags.assign(one);
  const pending = await request();
  await rpc.tags.unassign(one);
  await rpc.tags.assign(two);

  assert.partialDeepStrictEqual(await pending.approve(), {
    status: "pending",
    problem: "changed",
  });
  assert.partialDeepStrictEqual(await pending.open(), { problem: "changed" });
  assert.deepEqual(await rpc.tags.list(), [tag]);

  const current = await request();
  assert.partialDeepStrictEqual(await current.approve(), {
    status: "approved",
  });
  assert.deepEqual(await rpc.tags.list(), [renamed]);
});

void test("a request cannot be approved after its tag was edited or deleted", async (t) => {
  const { rpc, page, tag, request } = await startRequest(t);
  const edited = await request();
  await rpc.tags.rename({ tagId: tag.id, name: "Papers" });
  await rpc.tags.rename({ tagId: tag.id, name: "Reading" });
  assert.partialDeepStrictEqual(await edited.approve(), { problem: "changed" });

  const deleted = await request();
  await rpc.tags.delete({ tagId: tag.id });
  const recreated = await rpc.tags.create({ name: "Reading" });

  assert.partialDeepStrictEqual(await deleted.approve(), {
    status: "pending",
    problem: "deleted",
    repositories: [],
  });
  assert.deepEqual(await rpc.tags.list(), [recreated]);
  assert.deepEqual(await page.changes(), []);
});

void test("a name that was taken meanwhile blocks approval until it is free", async (t) => {
  const { rpc, page, tag, renamed, request } = await startRequest(t);
  const pending = await request();
  const other = await rpc.tags.create({ name: "BOOKS" });

  assert.partialDeepStrictEqual(await pending.open(), {
    status: "pending",
    problem: "name_taken",
  });
  assert.partialDeepStrictEqual(await pending.approve(), {
    status: "pending",
    problem: "name_taken",
  });
  assert.deepEqual(await rpc.tags.list(), [other, tag]);
  assert.deepEqual(await page.changes(), []);
  assert.equal(await pending.status(), "pending_confirmation");

  await rpc.tags.delete({ tagId: other.id });
  assert.partialDeepStrictEqual(await pending.approve(), {
    status: "approved",
  });
  assert.deepEqual(await rpc.tags.list(), [renamed]);
});

void test("the first answer is final", async (t) => {
  const { rpc, page, tag, renamed, request } = await startRequest(t);
  const refused = await request();

  assert.partialDeepStrictEqual(await refused.decline(), {
    status: "declined",
  });
  assert.partialDeepStrictEqual(await refused.approve(), {
    status: "declined",
  });
  assert.equal(await refused.status(), "declined");
  assert.deepEqual(await rpc.tags.list(), [tag]);
  assert.deepEqual(await page.changes(), []);

  const accepted = await request();

  const answers = await Promise.all(
    Array.from({ length: 5 }, async () => await accepted.approve())
  );

  assert.ok(answers.every(({ status }) => status === "approved"));
  assert.partialDeepStrictEqual(await accepted.decline(), {
    status: "approved",
  });
  assert.partialDeepStrictEqual(await accepted.open(), { status: "approved" });
  assert.equal(await accepted.status(), "approved");
  assert.deepEqual(await rpc.tags.list(), [renamed]);
  assert.equal(await page.countChanges(), 1);

  // The link stays used after the owner goes back to the old name.
  await rpc.tags.rename({ tagId: tag.id, name: "Reading" });
  await accepted.approve();
  assert.deepEqual(await rpc.tags.list(), [tag]);
  assert.equal(await page.countChanges(), 1);
});

void test("a request ends 15 minutes after the agent made it", async (t) => {
  const { app, rpc, page, tag, request } = await startRequest(t);
  const late = await request();
  await passTime(app, minutes(15));

  assert.partialDeepStrictEqual(await late.open(), {
    status: "expired",
    problem: null,
    repositories: [],
  });
  assert.partialDeepStrictEqual(await late.approve(), { status: "expired" });
  assert.partialDeepStrictEqual(await late.decline(), { status: "expired" });
  assert.deepEqual(await rpc.tags.list(), [tag]);
  assert.deepEqual(await page.changes(), []);
});

void test("a request can be approved just before it ends, and the agent hears about both", async (t) => {
  const { app, page, rpc, clientId, renamed, request } = await startRequest(t);
  const forgotten = await request();
  await passTime(app, minutes(1));
  const answered = await request();
  await passTime(app, minutes(14) - 5);
  assert.partialDeepStrictEqual(await answered.approve(), {
    status: "approved",
  });
  assert.deepEqual(await rpc.tags.list(), [renamed]);
  await passTime(app, 5);

  // Its access token expired as well, so the same connection gets another.
  const { access_token: token } = await connectAgain(
    app,
    clientId,
    page.cookie,
    manage
  );

  assert.partialDeepStrictEqual(await statusOf(app, token, forgotten.id), {
    status: "expired",
  });
  assert.partialDeepStrictEqual(await statusOf(app, token, answered.id), {
    status: "approved",
  });
});

void test("nobody else can see or answer a request", async (t) => {
  const { app, bob, connect, rpc, page, tag, request } = await startRequest(t);
  const { id } = await request();
  const { connect: connectBob } = await bob();
  const work = await openActivity(app, githubCode(secondGithub));
  const theirs = confirmationsOf(work);

  // The page still shows the first account, but the browser changed since.
  const outdated = confirmationsOf({
    rpc: work.rpc,
    sessionId: page.sessionId,
  });

  for (const action of ["open", "approve", "decline"] as const) {
    // oxlint-disable-next-line no-await-in-loop
    assert.equal(await errorStatus(theirs[action](id)), 404);
    // oxlint-disable-next-line no-await-in-loop
    assert.equal(await errorStatus(theirs[action](randomUUID())), 404);
    // oxlint-disable-next-line no-await-in-loop
    assert.equal(await errorStatus(outdated[action](id)), 403);
  }

  // Not even another connection of the same owner can ask about it.
  const strangers = [await connect(manage), await connectBob(manage)];

  for (const token of strangers) {
    // oxlint-disable-next-line no-await-in-loop
    const { isError, body } = await sendStatus(app, token, id);
    assert.equal(isError, true);
    assert.equal(errorSchema.parse(body).error.code, "not_found");
  }

  const own = confirmationsOf(page);
  assert.partialDeepStrictEqual(await own.open(id), { status: "pending" });
  assert.deepEqual(await rpc.tags.list(), [tag]);

  await post(app, "/sign-out", {}, page.cookie);

  for (const action of ["open", "approve", "decline"] as const) {
    // oxlint-disable-next-line no-await-in-loop
    assert.equal(await errorStatus(own[action](id)), 401);
  }

  // Signing in again continues with the same link.
  const again = confirmationsOf(await openActivity(app));
  assert.partialDeepStrictEqual(await again.approve(id), {
    status: "approved",
  });
});

void test("revoking a connection withdraws its requests", async (t) => {
  const { app, rpc, page, clientId, tag, request } = await startRequest(t);
  const pending = await request();
  const { sessionId } = page;
  const [connection] = await page.rpc.connections.list({ sessionId });

  await page.rpc.connections.revoke({
    sessionId,
    connectionId: connection.id,
  });
  assert.equal(await errorStatus(pending.approve()), 404);

  // Connecting the same client again does not bring them back.
  const { access_token: token } = await connectAgain(
    app,
    clientId,
    page.cookie,
    manage
  );

  assert.partialDeepStrictEqual(await sendStatus(app, token, pending.id), {
    isError: true,
  });
  assert.equal(await errorStatus(pending.open()), 404);
  assert.deepEqual(await rpc.tags.list(), [tag]);
});

void test("a connection that lost its permission cannot get an approval", async (t) => {
  const { app, rpc, page, clientId, token, tag, request } =
    await startRequest(t);

  const pending = await request();
  await connectAgain(app, clientId, page.cookie, "stars:read tags:read");

  assert.partialDeepStrictEqual(await pending.approve(), {
    status: "pending",
    problem: "not_permitted",
  });
  assert.deepEqual(await rpc.tags.list(), [tag]);

  const { isError, body } = await sendStatus(app, token, pending.id);
  assert.equal(isError, true);
  assert.equal(errorSchema.parse(body).error.code, "permission_required");
});

void test("turning writes off stops requests that are already waiting", async (t) => {
  const { app, rpc, page, token, tag, renamed, request } =
    await startRequest(t);

  const pending = await request();
  await setAgentOptions(app);

  assert.partialDeepStrictEqual(await pending.open(), {
    status: "pending",
    problem: "not_permitted",
  });
  assert.partialDeepStrictEqual(await pending.approve(), {
    problem: "not_permitted",
  });
  assert.deepEqual(await rpc.tags.list(), [tag]);
  assert.deepEqual(await page.changes(), []);

  const { tools } = await resultOf(await callMcp(app, token));
  assert.doesNotMatch(
    JSON.stringify(tools),
    /"rename_tag"|"get_confirmation_status"/u
  );

  await setAgentOptions(app, { writes: true });
  assert.partialDeepStrictEqual(await pending.approve(), {
    status: "approved",
  });
  assert.deepEqual(await rpc.tags.list(), [renamed]);
});

void test("an approval that races another change happens completely or not at all", async (t) => {
  const { rpc, page, request } = await startRequest(
    t,
    starred(1, "acme/rocket")
  );

  const { sessionId } = page;
  const [{ id: connectionId }] = await page.rpc.connections.list({ sessionId });
  let changes = 0;

  /** Whether the approval happened, after checking that nothing disagrees. */
  async function settle() {
    const [current] = await rpc.tags.list();
    const count = await page.countChanges();
    const isRenamed = current.name === "Books";
    assert.equal(count, changes + Number(isRenamed));
    changes = count;

    if (isRenamed) {
      await rpc.tags.rename({ tagId: current.id, name: "Reading" });
    }

    return isRenamed;
  }

  const [tag] = await rpc.tags.list();

  for (let round = 0; round < 6; round += 1) {
    // oxlint-disable-next-line no-await-in-loop -- Each round needs its own request.
    const pending = await request();
    const assignment = { githubRepoId: 1, tagId: tag.id };

    // oxlint-disable-next-line no-await-in-loop
    const [approved] = await Promise.all([
      pending.approve(),
      round % 2 === 0
        ? rpc.tags.assign(assignment)
        : rpc.tags.unassign(assignment),
    ]);

    // oxlint-disable-next-line no-await-in-loop -- The next round starts clean.
    assert.equal(approved.status === "approved", await settle());
  }

  const last = await request();
  await Promise.allSettled([
    last.approve(),
    page.rpc.connections.revoke({ sessionId, connectionId }),
  ]);
  await settle();
  assert.equal(await errorStatus(last.open()), 404);
});

void test("an approval that fails halfway changes nothing and can be repeated", async (t) => {
  const { app, rpc, page, tag, renamed, request } = await startRequest(t);
  const pending = await request();
  const db = await app.getD1Database("DB");
  await db.exec("ALTER TABLE agent_change_tag RENAME COLUMN effect TO moved");

  assert.equal(await errorStatus(pending.approve()), 500);
  assert.deepEqual(await rpc.tags.list(), [tag]);

  await db.exec("ALTER TABLE agent_change_tag RENAME COLUMN moved TO effect");
  assert.deepEqual(await page.changes(), []);
  assert.equal(await pending.status(), "pending_confirmation");
  assert.partialDeepStrictEqual(await pending.approve(), {
    status: "approved",
  });
  assert.deepEqual(await rpc.tags.list(), [renamed]);
});

void test("deleting the account clears its requests at once", async (t) => {
  const { app, page, rpc, tag, request } = await startRequest(
    t,
    starred(1, "acme/rocket")
  );

  await rpc.tags.assign({ githubRepoId: 1, tagId: tag.id });
  const { id } = await request();
  const { cookie, sessionId } = page;
  const deleted = await post(app, "/delete-account", { sessionId }, cookie);
  assert.equal(deleted.status, 200, await deleted.text());

  const again = confirmationsOf(await openActivity(app));
  assert.equal(await errorStatus(again.open(id)), 404);
  assert.equal(await errorStatus(again.approve(id)), 404);

  // Erased data cannot be seen from outside, so look at what is stored.
  const db = await app.getD1Database("DB");

  const { results } = await db
    .prepare("SELECT * FROM agent_confirmation")
    .all();

  assert.deepEqual(results, []);
});

void test("the affected repositories are not kept once a request ends", async (t) => {
  const { app, page, rpc, tag, request } = await startRequest(
    t,
    starred(1, "acme/rocket")
  );

  await rpc.tags.assign({ githubRepoId: 1, tagId: tag.id });

  async function storedLists() {
    // Restarting the Worker ends earlier handles.
    const db = await app.getD1Database("DB");

    const { results } = await db
      .prepare(
        "SELECT count(*) AS requests, count(assigned_stars) AS lists FROM agent_confirmation"
      )
      .all();

    return results;
  }

  await request();
  const declined = await request();
  const approved = await request();
  await declined.decline();
  await approved.approve();
  assert.deepEqual(await storedLists(), [{ requests: 3, lists: 1 }]);

  await passTime(app, minutes(16));
  // A new Worker instance has not cleaned up yet. Opening Activity does.
  await setAgentOptions(app, { writes: true });
  await page.changes();
  await eventually(async () => {
    assert.deepEqual(await storedLists(), [{ requests: 3, lists: 0 }]);
  });
});

void test("restoring assignments cannot revive an obsolete request, even before the owner opens it", async (t) => {
  const { app, rpc, page, tag, request, token } = await startRequest(
    t,
    starred(1, "acme/one")
  );

  const link = { githubRepoId: 1, tagId: tag.id };
  const fromWeb = await request();
  await rpc.tags.assign(link);
  assert.partialDeepStrictEqual(await fromWeb.approve(), {
    problem: "changed",
  });
  await rpc.tags.unassign(link);
  assert.partialDeepStrictEqual(await fromWeb.approve(), {
    problem: "changed",
  });
  const fromAgent = await request();
  const added = await applyTags(app, token, "assign_tags", 1, [tag.id]);
  await page.undo(added);
  assert.partialDeepStrictEqual(await fromAgent.approve(), {
    problem: "changed",
  });
  assert.equal(await fromAgent.status(), "pending_confirmation");
  assert.deepEqual(await rpc.tags.list(), [tag]);
  await rpc.tags.assign(link);
  const fresh = await request();
  await rpc.tags.assign(link);
  assert.partialDeepStrictEqual(await fresh.approve(), { status: "approved" });
});
