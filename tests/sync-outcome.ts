import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import { isDefinedError, safe } from "@orpc/client";
import { Response as WorkerResponse } from "miniflare";
import type { Request as WorkerRequest } from "miniflare";
import { z } from "zod";

import { signIn } from "./fixtures/app-session.ts";
import { startWorker } from "./fixtures/app-worker.ts";
import { firstGithub, githubOAuthPayload } from "./fixtures/github-oauth.ts";
import { githubStarredRepo } from "./fixtures/github-stars.ts";

const origin = "https://hoshino.example.org";

const never = {
  lastSyncStatus: "never",
  lastSyncedAt: null,
  lastCompleteSyncAt: null,
};

type Stars = "unavailable" | { ids: number[]; sponsorships: boolean };

function repository(id: number) {
  const { repo } = githubStarredRepo;

  return {
    ...githubStarredRepo,
    repo: { ...repo, id, node_id: `node-${id}`, name: `repo-${id}` },
  };
}

// The OAuth code picks the account. Its access token identifies later requests.
function fakeGithub() {
  const library = new Map<string, Stars>();

  const accounts = ["alice", "bob"].map((login, index) => ({
    ...firstGithub,
    id: index + 1,
    login,
    accessToken: `synthetic-${login}`,
  }));

  function find(login: string) {
    const account = accounts.find((candidate) => candidate.login === login);
    assert.ok(account);

    return account;
  }

  async function handler(request: WorkerRequest) {
    const { origin: host, pathname } = new URL(request.url);

    if (host === "https://github.com") {
      const code = new URLSearchParams(await request.text()).get("code");

      return WorkerResponse.json(
        githubOAuthPayload(request.url, find(code ?? ""))
      );
    }

    const token = request.headers.get("authorization")?.split(" ")[1];
    const account = find(token?.replace("synthetic-", "") ?? "");

    const stars = library.get(account.login) ?? {
      ids: [],
      sponsorships: true,
    };

    if (pathname === "/user/starred") {
      return stars === "unavailable"
        ? new WorkerResponse(null, { status: 503 })
        : WorkerResponse.json(stars.ids.map(repository));
    }

    if (pathname === "/graphql") {
      assert.ok(stars !== "unavailable");

      return stars.sponsorships
        ? WorkerResponse.json({
            data: {
              nodes: stars.ids.map((id) => ({
                id: `node-${id}`,
                hasSponsorshipsEnabled: false,
              })),
            },
          })
        : new WorkerResponse(null, { status: 503 });
    }

    return WorkerResponse.json(
      githubOAuthPayload(request.url, account, `${account.login}@example.com`)
    );
  }

  return {
    handler,
    serve: (login: string, stars: Stars) => {
      library.set(login, stars);
    },
  };
}

type Rpc = Awaited<ReturnType<typeof signIn>>["rpc"];

async function syncAfterCooldown(rpc: Rpc) {
  const { data, error } = await safe(rpc.stars.sync());

  if (isDefinedError(error) && error.code === "SYNC_COOLDOWN") {
    await delay(Date.parse(error.data.retryAt) - Date.now() + 1);

    return await rpc.stars.sync();
  }

  if (error) {
    throw error;
  }

  return data;
}

async function outcome(rpc: Rpc) {
  const { lastSyncStatus, lastSyncedAt, lastCompleteSyncAt } =
    await rpc.stars.facets();

  return { lastSyncStatus, lastSyncedAt, lastCompleteSyncAt };
}

async function twoLibraries(context: Parameters<typeof startWorker>[1]) {
  const github = fakeGithub();
  const app = await startWorker(origin, context, undefined, github.handler);
  const alice = await signIn(app, origin, "alice");
  const bob = await signIn(app, origin, "bob");

  return { app, github, alice, bob };
}

void test("a complete sync with no stars has a sync time for that user only", async (t) => {
  const { alice, bob } = await twoLibraries(t);
  assert.deepEqual(await outcome(alice.rpc), never);

  const startedAt = new Date();
  assert.deepEqual(await alice.rpc.stars.sync(), { count: 0, partial: false });

  const { lastSyncStatus, lastSyncedAt, lastCompleteSyncAt } = await outcome(
    alice.rpc
  );

  assert.equal(lastSyncStatus, "complete");
  assert.ok(lastSyncedAt && lastSyncedAt >= startedAt);
  assert.ok(lastSyncedAt <= new Date());
  assert.deepEqual(lastCompleteSyncAt, lastSyncedAt);
  assert.deepEqual(await outcome(bob.rpc), never);
});

async function activeIds(rpc: Rpc) {
  const { items } = await rpc.stars.list({});

  return items.map(({ githubRepoId }) => githubRepoId);
}

void test("partial and failed syncs keep the last complete time until another sync completes", async (t) => {
  const { github, alice, bob } = await twoLibraries(t);
  github.serve("alice", { ids: [2, 1], sponsorships: true });
  await alice.rpc.stars.sync();
  const complete = await outcome(alice.rpc);
  assert.equal(complete.lastSyncStatus, "complete");

  github.serve("alice", { ids: [2], sponsorships: false });
  assert.deepEqual(await syncAfterCooldown(alice.rpc), {
    count: 1,
    partial: true,
  });
  const partial = await outcome(alice.rpc);
  assert.equal(partial.lastSyncStatus, "partial");
  assert.ok(partial.lastSyncedAt && complete.lastSyncedAt);
  assert.ok(partial.lastSyncedAt > complete.lastSyncedAt);
  assert.deepEqual(partial.lastCompleteSyncAt, complete.lastSyncedAt);
  assert.deepEqual(await activeIds(alice.rpc), [2, 1]);

  github.serve("alice", "unavailable");
  await assert.rejects(syncAfterCooldown(alice.rpc), { status: 500 });
  assert.deepEqual(await outcome(alice.rpc), partial);
  assert.deepEqual(await activeIds(alice.rpc), [2, 1]);

  github.serve("alice", { ids: [2], sponsorships: true });
  await syncAfterCooldown(alice.rpc);
  const refreshed = await outcome(alice.rpc);
  assert.equal(refreshed.lastSyncStatus, "complete");
  assert.ok(refreshed.lastSyncedAt);
  assert.ok(refreshed.lastSyncedAt > partial.lastSyncedAt);
  assert.deepEqual(refreshed.lastCompleteSyncAt, refreshed.lastSyncedAt);
  assert.deepEqual(await activeIds(alice.rpc), [2]);
  assert.deepEqual(await outcome(bob.rpc), never);
});

void test("a first sync that fails or is partial never reports a complete sync", async (t) => {
  const { github, alice, bob } = await twoLibraries(t);
  await alice.rpc.stars.sync();
  const other = await outcome(alice.rpc);

  github.serve("bob", "unavailable");
  await assert.rejects(bob.rpc.stars.sync(), { status: 500 });
  assert.deepEqual(await outcome(bob.rpc), never);

  github.serve("bob", { ids: [1], sponsorships: false });
  await syncAfterCooldown(bob.rpc);
  const { lastSyncedAt, ...partial } = await outcome(bob.rpc);
  assert.ok(lastSyncedAt);
  assert.deepEqual(partial, {
    lastSyncStatus: "partial",
    lastCompleteSyncAt: null,
  });
  assert.deepEqual(await outcome(alice.rpc), other);
});

void test("deleting an account removes its sync outcome and a new account starts fresh", async (t) => {
  const { app, github, alice, bob } = await twoLibraries(t);
  github.serve("alice", { ids: [1], sponsorships: true });
  await alice.rpc.stars.sync();
  await bob.rpc.stars.sync();
  const kept = await outcome(bob.rpc);

  const headers = {
    origin,
    cookie: alice.cookie,
    "content-type": "application/json",
  };

  const session = await app.dispatchFetch(`${origin}/api/auth/get-session`, {
    headers,
  });

  const current = z
    .object({ session: z.object({ id: z.string() }) })
    .parse(await session.json());

  const deletion = await app.dispatchFetch(
    `${origin}/api/auth/delete-account`,
    {
      method: "POST",
      headers,
      body: JSON.stringify({ sessionId: current.session.id }),
    }
  );

  assert.equal(deletion.status, 200);
  await deletion.body?.cancel();
  await assert.rejects(alice.rpc.stars.facets(), { status: 401 });

  const db = await app.getD1Database("DB");
  const stored = await db.prepare("SELECT * FROM sync_outcome").all();
  assert.equal(stored.results.length, 1);

  const returning = await signIn(app, origin, "alice");
  assert.deepEqual(await outcome(returning.rpc), never);
  assert.deepEqual(await outcome(bob.rpc), kept);
});
