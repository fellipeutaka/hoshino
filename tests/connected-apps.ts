import assert from "node:assert/strict";
import { test } from "node:test";
import type { TestContext } from "node:test";
import { setTimeout } from "node:timers/promises";

import { ORPCError, safe } from "@orpc/client";
import { Response as WorkerResponse } from "miniflare";
import type { Miniflare, Request as WorkerRequest } from "miniflare";

import { changeBatch } from "./fixtures/agent-assignments.ts";
import { starred } from "./fixtures/agent-library.ts";
import { manage, startTagWorker } from "./fixtures/agent-tags.ts";
import { signIn } from "./fixtures/app-session.ts";
import { startWorker, workerOptions } from "./fixtures/app-worker.ts";
import { assertFits, local, openBrowser } from "./fixtures/browser.ts";
import {
  githubCode,
  githubOAuthPayload,
  secondGithub,
} from "./fixtures/github-oauth.ts";
import {
  approve,
  callMcp,
  callTool,
  canonical,
  connect,
  days,
  passTime,
  post,
  registerClient,
  renew,
  resultOf,
  sessionOf,
  setAgentOptions,
  startAgentWorker,
  tokensOf,
} from "./fixtures/mcp-client.ts";

async function openPage(app: Miniflare, code?: string) {
  const { cookie, rpc } = await signIn(app, canonical, code);
  const sessionId = await sessionOf(app, cookie);
  assert.ok(sessionId);

  return {
    cookie,
    sessionId,
    rpc: rpc.connections,
    list: async () => await rpc.connections.list({ sessionId }),
  };
}

type Page = Awaited<ReturnType<typeof openPage>>;

async function find(page: Page, clientName: string) {
  const connections = await page.list();

  const connection = connections.find(
    (candidate) => candidate.clientName === clientName
  );

  assert.ok(connection, `Expected ${clientName} to be connected`);

  return connection;
}

async function lastUse(page: Page, clientName: string) {
  const { lastUsedAt } = await find(page, clientName);

  return lastUsedAt?.getTime() ?? null;
}

/** Wait until the Worker has recorded a use after the given time. */
async function usedAfter(page: Page, clientName: string, earlier: number) {
  const deadline = Date.now() + 5000;

  for (;;) {
    // oxlint-disable-next-line no-await-in-loop -- Each attempt follows the last.
    const recorded = await lastUse(page, clientName);

    if (recorded !== null && recorded > earlier) {
      return recorded;
    }

    assert.ok(Date.now() < deadline, "Expected a recorded use");
    // oxlint-disable-next-line no-await-in-loop -- Pause between attempts.
    await setTimeout(50);
  }
}

async function assertRefused(app: Miniflare, token: string) {
  const response = await callMcp(app, token);
  await response.text();
  assert.equal(response.status, 401);
}

async function assertNotRenewed(
  app: Miniflare,
  clientId: string,
  token: string
) {
  const response = await renew(app, clientId, token);
  await response.text();
  assert.equal(response.status, 400);
}

async function errorStatus(call: Promise<unknown>) {
  const { error } = await safe(call);
  assert.ok(error instanceof ORPCError, "Expected the call to fail");

  return error.status;
}

async function start(t: TestContext) {
  const app = await startAgentWorker(t);

  return { app, page: await openPage(app) };
}

void test("the owner sees each connection with its approved permissions", async (t) => {
  const { app, page } = await start(t);

  assert.deepEqual(await page.list(), []);

  const before = Date.now();
  await connect(app, page.cookie, "Laptop");
  const desk = await registerClient(app, "Desk");
  await approve(app, desk, page.cookie, "stars:read tags:read");

  const connections = await page.list();

  // Most recent first.
  assert.deepEqual(
    connections.map(({ clientName, permissions, lastUsedAt }) => ({
      clientName,
      permissions,
      lastUsedAt,
    })),
    [
      {
        clientName: "Desk",
        permissions: ["stars:read", "tags:read"],
        lastUsedAt: null,
      },
      { clientName: "Laptop", permissions: ["stars:read"], lastUsedAt: null },
    ]
  );

  // Activity identifies a connection by its client name and exact start time.
  assert.ok(connections[0].connectedAt > connections[1].connectedAt);

  for (const { connectedAt } of connections) {
    assert.ok(connectedAt.getTime() >= before);
    assert.ok(connectedAt.getTime() <= Date.now());
  }
});

void test("a page never shows or changes another account's connections", async (t) => {
  const { app, page: personal } = await start(t);
  const work = await openPage(app, githubCode(secondGithub));
  const { tokens } = await connect(app, personal.cookie, "Personal agent");
  const { id } = await find(personal, "Personal agent");

  assert.deepEqual(await work.list(), []);

  // The page still shows the first account, but the browser changed since.
  const { sessionId } = personal;
  assert.equal(await errorStatus(work.rpc.list({ sessionId })), 403);
  assert.equal(
    await errorStatus(work.rpc.revoke({ sessionId, connectionId: id })),
    403
  );

  // Another account's connection looks the same as one that is already gone.
  await work.rpc.revoke({ sessionId: work.sessionId, connectionId: id });
  await resultOf(await callMcp(app, tokens.access_token));

  // Signing in again starts another session of the same account.
  const again = await openPage(app);
  assert.equal(await errorStatus(again.rpc.list({ sessionId })), 403);
  await find(again, "Personal agent");
});

void test("signing out hides connections without ending them", async (t) => {
  const { app, page } = await start(t);
  const { tokens } = await connect(app, page.cookie, "Laptop");
  const { id } = await find(page, "Laptop");
  const { cookie, sessionId } = page;

  const signedOut = await post(app, "/sign-out", {}, cookie);
  assert.equal(signedOut.status, 200);

  assert.equal(await errorStatus(page.list()), 401);
  assert.equal(
    await errorStatus(page.rpc.revoke({ sessionId, connectionId: id })),
    401
  );
  await resultOf(await callMcp(app, tokens.access_token));
});

void test("revoking one connection leaves the others working", async (t) => {
  const { app, page } = await start(t);
  const { sessionId } = page;
  const lost = await connect(app, page.cookie, "Lost laptop");
  const kept = await connect(app, page.cookie, "Desk");
  const { id } = await find(page, "Lost laptop");

  await page.rpc.revoke({ sessionId, connectionId: id });

  await assertRefused(app, lost.tokens.access_token);
  await assertNotRenewed(app, lost.clientId, lost.tokens.refresh_token);

  const remaining = await page.list();
  assert.deepEqual(
    remaining.map(({ clientName }) => clientName),
    ["Desk"]
  );
  await resultOf(await callMcp(app, kept.tokens.access_token));
  await tokensOf(await renew(app, kept.clientId, kept.tokens.refresh_token));

  // Another tab may have revoked it first.
  await page.rpc.revoke({ sessionId, connectionId: id });

  // Claude Code connects again with the client ID it already has.
  const returned = await approve(app, lost.clientId, page.cookie);
  await resultOf(await callMcp(app, returned.access_token));
  await assertRefused(app, lost.tokens.access_token);
});

void test("connections that ended are not listed", async (t) => {
  const { app, page } = await start(t);
  await connect(app, page.cookie, "Forgotten");
  const used = await connect(app, page.cookie, "Used");

  await passTime(app, days(60));
  await tokensOf(await renew(app, used.clientId, used.tokens.refresh_token));
  await passTime(app, days(31));

  const connections = await page.list();
  assert.deepEqual(
    connections.map(({ clientName }) => clientName),
    ["Used"]
  );
});

void test("paused grants are separate from active permissions", async (t) => {
  const app = await startAgentWorker(t, { writes: true });
  const page = await openPage(app);
  const clientId = await registerClient(app, "Organizer");
  const scope = "stars:read tags:read tags:write";
  await approve(app, clientId, page.cookie, scope);

  const writer = await find(page, "Organizer");
  assert.deepEqual(writer.permissions, scope.split(" "));

  await setAgentOptions(app);

  const reader = await find(page, "Organizer");
  assert.deepEqual(reader.permissions, ["stars:read", "tags:read"]);
  assert.deepEqual(reader.paused, ["tags:write"]);
});

void test("last use follows accepted requests, at most every 15 minutes", async (t) => {
  const { app, page } = await start(t);
  const laptop = await connect(app, page.cookie, "Laptop");
  await connect(app, page.cookie, "Desk");
  const token = laptop.tokens.access_token;
  const before = Date.now();

  assert.equal(await lastUse(page, "Laptop"), null);

  await resultOf(await callMcp(app, token));
  const first = await usedAfter(page, "Laptop", before - 1);
  assert.equal(await lastUse(page, "Desk"), null);

  await passTime(app, 10 * 60);
  const aged = await lastUse(page, "Laptop");
  assert.equal(aged, first - 10 * 60 * 1000);

  // Later requests do not write again until the record is 15 minutes old.
  await Promise.all(
    Array.from({ length: 5 }, async () => {
      await resultOf(await callMcp(app, token));
    })
  );
  await setTimeout(200);
  assert.equal(await lastUse(page, "Laptop"), aged);

  // The access token expired by now, so this request is refused.
  await passTime(app, 6 * 60);
  const stale = await lastUse(page, "Laptop");
  await assertRefused(app, token);
  await setTimeout(200);
  assert.equal(await lastUse(page, "Laptop"), stale);

  const renewed = await tokensOf(
    await renew(app, laptop.clientId, laptop.tokens.refresh_token)
  );

  await resultOf(await callMcp(app, renewed.access_token));
  const latest = await usedAfter(page, "Laptop", stale ?? 0);
  assert.ok(latest >= first);

  // Approving again changes the same connection, so its last use stays.
  await approve(app, laptop.clientId, page.cookie);
  assert.equal(await lastUse(page, "Laptop"), latest);
});

void test("owner controls still require the current session while agents are off", async (t) => {
  const app = await startWorker(canonical, t);
  const { rpc, sessionId } = await openPage(app);
  assert.deepEqual(await rpc.list({ sessionId }), []);
  const stale = { sessionId: "another session" };
  assert.equal(await errorStatus(rpc.list(stale)), 403);
  assert.equal(
    await errorStatus(rpc.revoke({ ...stale, connectionId: "synthetic" })),
    403
  );
});

void test("the page is private and carries no connection details", async (t) => {
  const { app, page } = await start(t);
  await connect(app, page.cookie, "Synthetic laptop");

  const document = await app.dispatchFetch(
    `${canonical}/settings/connections`,
    { headers: { cookie: page.cookie } }
  );

  const html = await document.text();

  assert.equal(document.status, 200);
  assert.match(document.headers.get("cache-control") ?? "", /no-store/u);
  assert.equal(document.headers.get("x-robots-tag"), "noindex");
  assert.match(html, /<h1[^>]*>Connected apps/u);
  assert.doesNotMatch(html, /Synthetic laptop|alice/u);
});

void test("a phone and keyboard can do everything without contacting GitHub", async (t) => {
  const contacted: string[] = [];

  const github = async (request: WorkerRequest) => {
    contacted.push(request.url);
    await request.text();

    return WorkerResponse.json(githubOAuthPayload(request.url));
  };

  const options = { mcp: true, writes: true };
  const app = await startWorker(canonical, t, undefined, github, options);
  const { cookie: agentCookie } = await openPage(app);
  const longName = `Agent${"-with-an-unbroken-name".repeat(6)}`;
  await connect(app, agentCookie, "Laptop");
  await connect(app, agentCookie, longName);

  const organizer = await approve(
    app,
    await registerClient(app, longName),
    agentCookie,
    "stars:read tags:read tags:write"
  );

  const longTag = "Unbroken".repeat(6);

  const created = await callTool(app, organizer.access_token, "create_tag", {
    name: longTag,
    idempotencyKey: "synthetic-key",
  });

  assert.equal(created.isError, false);

  await app.setOptions(workerOptions(local, undefined, github, options));
  const { cookie } = await signIn(app, local);
  const page = await openBrowser(t, app, cookie);
  const problems: string[] = [];
  page.on("pageerror", ({ message }) => problems.push(message));
  page.on("console", (message) => {
    if (message.type() === "error") {
      problems.push(message.text());
    }
  });
  contacted.length = 0;

  await page.goto(local);
  await page.getByRole("link", { name: "Connected apps" }).press("Enter");
  await page.waitForURL(`${local}/settings/connections`);
  await page.getByRole("heading", { name: longName }).first().waitFor();
  await assertFits(page);

  await page.getByText(`${local}/mcp`, { exact: true }).waitFor();
  await page.getByRole("tab", { name: "Codex" }).press("ArrowRight");
  await page.getByText("claude mcp login hoshino").waitFor();
  await assertFits(page);
  await page.getByRole("tab", { name: "Claude Code" }).press("ArrowRight");
  await page.getByText(/dynamic client registration/u).waitFor();

  const undo = page.getByRole("button", { name: "Undo" });
  await undo.waitFor();
  const undoBox = await undo.boundingBox();
  assert.ok(undoBox && undoBox.height >= 44, "Expected a comfortable target");
  await undo.press("Enter");
  await page.getByText(/^Undone\. The tag/u).waitFor();
  assert.match((await page.locator(":focus").textContent()) ?? "", /^Undone/u);
  assert.equal(await undo.count(), 0);
  await assertFits(page);

  const revoke = page
    .getByRole("button", { name: `Revoke ${longName}` })
    .first();

  const box = await revoke.boundingBox();
  assert.ok(box && box.height >= 44, "Expected a comfortable touch target");
  await revoke.press("Enter");

  const dialog = page.getByRole("alertdialog");
  await dialog.waitFor();
  await assertFits(page);
  const focused = page.locator(":focus");
  const cancelFocused = page.locator(":focus", { hasText: "Cancel" });
  await cancelFocused.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "detached" });
  assert.equal(await focused.getAttribute("aria-label"), `Revoke ${longName}`);

  await page.keyboard.press("Enter");
  await cancelFocused.waitFor();
  await page.keyboard.press("Tab");
  assert.equal(await focused.textContent(), "Revoke access");
  await page.keyboard.press("Enter");
  await page.getByText(/can no longer access your library/u).waitFor();
  await dialog.waitFor({ state: "detached" });
  assert.match((await focused.textContent()) ?? "", /can no longer access/u);

  await page.reload();
  await page.getByRole("heading", { name: "Laptop" }).waitFor();
  await page
    .getByRole("heading", { name: `Created tag “${longTag}”` })
    .waitFor();
  assert.equal(await page.getByRole("heading", { name: longName }).count(), 1);

  // Every page about agents leads back to the connections by keyboard.
  await page.getByRole("link", { name: "Privacy policy" }).press("Enter");
  await page.waitForURL(`${local}/privacy`);
  await assertFits(page);
  await page.getByRole("link", { name: "Connected apps" }).press("Enter");
  await page.waitForURL(`${local}/settings/connections`);
  await page.getByRole("heading", { name: "Laptop" }).waitFor();

  assert.deepEqual(problems, []);

  // The browser logs the server's 404 for this request, so check before it.
  await page.goto(`${local}/connect?expired`);
  await page.getByText(/invalid or has expired/u).waitFor();
  await assertFits(page);
  const back = page.getByRole("link", { name: "Connected apps" });
  const backBox = await back.boundingBox();
  assert.ok(backBox && backBox.height >= 44, "Expected a comfortable target");
  await back.press("Enter");
  await page.getByRole("heading", { name: "Laptop" }).waitFor();

  assert.deepEqual(contacted, []);
});

void test("a keyboard can inspect and undo a batch on a phone after shutdown", async (t) => {
  const ids = Array.from({ length: 51 }, (_, i) => i + 1);
  const stars = ids.map((id) => starred(id, `acme/${"long".repeat(15)}-${id}`));
  const { app, connect: authorize } = await startTagWorker(t, ...stars);
  await changeBatch(app, await authorize(manage), "assign_tags", {
    repositories: ids,
    tags: ["Reading"],
    createMissingTags: true,
  });
  await app.setOptions(workerOptions(local, stars));
  const { cookie } = await signIn(app, local);
  const page = await openBrowser(t, app, cookie);
  await page.goto(`${local}/settings/connections`);
  await page.getByText(/Agent access is paused/u).waitFor();
  await page.getByText(/Manage tags/u).waitFor();
  assert.equal(
    await page.getByRole("heading", { name: "Connect an agent" }).count(),
    0
  );
  await page.getByRole("button", { name: "Show repositories" }).press("Enter");
  const list = page.getByRole("list", { name: "Changed repositories" });
  const more = page.getByRole("button", { name: "Show more repositories" });
  await more.waitFor();
  assert.equal(await list.getByRole("listitem").count(), 50);
  await more.press("Enter");
  await list
    .getByRole("listitem")
    .nth(50)
    .and(page.locator(":focus"))
    .waitFor();
  assert.equal(await list.getByRole("listitem").count(), 51);
  assert.match(
    (await page.locator(":focus").textContent()) ?? "",
    /acme\/long.+Reading/u
  );
  await assertFits(page);
  await page.getByRole("button", { name: "Hide repositories" }).press("Enter");
  assert.equal(await list.count(), 0);
  await page.getByRole("button", { name: "Undo" }).press("Enter");
  await page
    .locator(":focus")
    .filter({ hasText: /Undone.*51/u })
    .waitFor();
  await assertFits(page);
});

void test("a keyboard can reveal every kept tag on a phone", async (t) => {
  const stars = Array.from({ length: 10 }, (_, index) =>
    starred(index + 1, `acme/repo-${index}`)
  );

  const {
    app,
    connect: authorize,
    page: owner,
  } = await startTagWorker(t, ...stars);

  const token = await authorize(manage);

  const names = Array.from({ length: 100 }, (_, i) =>
    String(i).padStart(50, "A")
  );

  const assign = async (offset: number) =>
    await changeBatch(app, token, "assign_tags", {
      assignments: Array.from({ length: 5 }, (_, i) => ({
        repository: i + offset,
        tags: names.slice(i * 20, i * 20 + 20),
      })),
      createMissingTags: true,
    });

  const first = await assign(1);
  await assign(6);
  assert.ok(first.operationId);
  await owner.undo(first.operationId);
  await app.setOptions(workerOptions(local, stars));
  const { cookie } = await signIn(app, local);
  const page = await openBrowser(t, app, cookie);
  await page.goto(`${local}/settings/connections`);
  await page.getByText("Kept", { exact: true }).waitFor();
  const toggle = page.getByRole("button", { name: "Show all 100 kept tags" });
  assert.equal(await toggle.count(), 1);
  await toggle.press("Enter");
  const list = page.getByRole("list", { name: "Kept tags" });
  await list.waitFor();
  const visible = await list.getByRole("listitem").allTextContents();
  assert.deepEqual(visible.toSorted(), names.toSorted());
  await assertFits(page);
  await page.keyboard.press("Space");
  assert.equal(await list.count(), 0);
  assert.equal(await toggle.and(page.locator(":focus")).count(), 1);
});
