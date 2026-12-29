import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

import type { Miniflare } from "miniflare";
import { z } from "zod";

import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import { signIn, syncAfterCooldown } from "./fixtures/app-session.ts";
import { syncCooldownSeconds } from "./fixtures/app-worker.ts";
import { githubCode, secondGithub } from "./fixtures/github-oauth.ts";
import {
  approve,
  callTool,
  canonical,
  registerClient,
} from "./fixtures/mcp-client.ts";

const secret = { private: true, visibility: "private" };
const withTags = "stars:read tags:read";
const withPrivate = "stars:read stars:read:private";

async function summarize(app: Miniflare, token: string) {
  const { isError, body } = await callTool(app, token, "get_library_summary");
  assert.equal(isError, false, JSON.stringify(body));

  return body;
}

/** The summary without the sync fields, which have tests of their own. */
async function countsOf(app: Miniflare, token: string) {
  const { lastSyncStatus, lastSyncedAt, lastCompleteSyncAt, ...counts } =
    await summarize(app, token);

  return counts;
}

void test("each agent gets totals of exactly the repositories it can read", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t);

  const kept = [
    starred(1, "zeta/one", { language: "Zig" }),
    starred(2, "acme/one", { language: null }),
    starred(3, "acme/two", { language: "Go" }),
    starred(4, "beta/one", { language: "Go" }),
    starred(5, "vault/one", { ...secret, language: "Haskell" }),
    starred(6, "vault/two", { ...secret, language: "Go" }),
    starred(7, "vault/three", { ...secret, language: null }),
    starred(8, "corp/one", {
      private: true,
      visibility: "internal",
      language: "COBOL",
    }),
    starred(9, "ghost/one", { visibility: undefined, language: "Ada" }),
  ];

  const owner = await alice(
    ...kept,
    starred(10, "gone/one", { language: "Perl" })
  );

  owner.star(...kept);
  await syncAfterCooldown(owner.rpc);
  const other = await bob(starred(5, "vault/one", secret));

  assert.deepEqual(await countsOf(app, await owner.connect()), {
    total: 4,
    visibility: { public: 4 },
    languages: [
      { language: "Go", count: 2 },
      { language: "Zig", count: 1 },
      { language: null, count: 1 },
    ],
    topOwners: [
      { ownerLogin: "acme", count: 2 },
      { ownerLogin: "beta", count: 1 },
      { ownerLogin: "zeta", count: 1 },
    ],
  });

  assert.deepEqual(await countsOf(app, await owner.connect(withPrivate)), {
    total: 7,
    visibility: { public: 4, private: 3 },
    languages: [
      { language: "Go", count: 3 },
      { language: null, count: 2 },
      { language: "Haskell", count: 1 },
      { language: "Zig", count: 1 },
    ],
    topOwners: [
      { ownerLogin: "vault", count: 3 },
      { ownerLogin: "acme", count: 2 },
      { ownerLogin: "beta", count: 1 },
      { ownerLogin: "zeta", count: 1 },
    ],
  });

  assert.deepEqual(await countsOf(app, await other.connect(withPrivate)), {
    total: 1,
    visibility: { public: 0, private: 1 },
    languages: [{ language: "TypeScript", count: 1 }],
    topOwners: [{ ownerLogin: "vault", count: 1 }],
  });

  assert.deepEqual(await countsOf(app, await other.connect()), {
    total: 0,
    visibility: { public: 0 },
    languages: [],
    topOwners: [],
  });
});

void test("tag statistics count only assignments to repositories the agent can read", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t);

  const kept = [
    starred(1, "acme/both"),
    starred(2, "acme/tagged"),
    starred(3, "acme/bare"),
    starred(4, "vault/tagged", secret),
    starred(5, "vault/bare", secret),
    starred(6, "corp/tagged", { private: true, visibility: "internal" }),
    starred(7, "ghost/tagged", { visibility: undefined }),
    starred(8, "ghost/bare", { visibility: undefined }),
  ];

  const owner = await alice(...kept, starred(9, "gone/tagged"));
  const other = await bob(starred(1, "acme/both"), starred(3, "acme/bare"));
  const { rpc } = owner;

  const space = await rpc.tags.create({ name: "Space" });
  const tools = await rpc.tags.create({ name: "Dev Tools" });
  const hidden = await rpc.tags.create({ name: "Classified" });
  await rpc.tags.create({ name: "Later" });

  const assignments: [number, { id: string }][] = [
    [1, space],
    [1, tools],
    [2, tools],
    [4, space],
    [4, hidden],
    ...[6, 7, 9].flatMap((id): [number, typeof space][] => [
      [id, space],
      [id, hidden],
    ]),
  ];

  for (const [githubRepoId, { id: tagId }] of assignments) {
    // oxlint-disable-next-line no-await-in-loop
    await rpc.tags.assign({ githubRepoId, tagId });
  }

  const namesake = await other.rpc.tags.create({ name: "space" });
  await other.rpc.tags.assign({ githubRepoId: 3, tagId: namesake.id });
  owner.star(...kept);
  await syncAfterCooldown(rpc);

  // A tag with only hidden assignments is as absent as an unused one.
  const { topTags, untagged, total } = await countsOf(
    app,
    await owner.connect(withTags)
  );

  assert.deepEqual(
    { topTags, untagged, total },
    {
      topTags: [
        { id: tools.id, name: "Dev Tools", count: 2 },
        { id: space.id, name: "Space", count: 1 },
      ],
      untagged: 1,
      total: 3,
    }
  );

  const all = await countsOf(
    app,
    await owner.connect(`${withPrivate} tags:read`)
  );

  assert.deepEqual(
    { topTags: all.topTags, untagged: all.untagged, total: all.total },
    {
      topTags: [
        { id: tools.id, name: "Dev Tools", count: 2 },
        { id: space.id, name: "Space", count: 2 },
        { id: hidden.id, name: "Classified", count: 1 },
      ],
      untagged: 2,
      total: 5,
    }
  );

  const others = await countsOf(app, await other.connect(withTags));
  assert.deepEqual(others.topTags, [
    { id: namesake.id, name: "space", count: 1 },
  ]);
  assert.equal(others.untagged, 1);

  const starsOnly = await countsOf(app, await owner.connect(withPrivate));
  assert.equal(starsOnly.total, 5);
  assert.doesNotMatch(
    JSON.stringify(starsOnly),
    /topTags|untagged|Space|Classified/u
  );
});

void test("a summary covers a library larger than any search page", async (t) => {
  const { app, alice } = await startLibraryWorker(t);

  // Owner 1 has one repository, owner 2 has two, up to 15 for owner 15.
  const owners = Array.from({ length: 15 }, (_, index) => index + 1);

  const { connect, rpc } = await alice(
    ...owners.flatMap((owner) =>
      Array.from({ length: owner }, (_, index) =>
        starred(owner * 100 + index, `owner-${owner}/repo-${index}`)
      )
    )
  );

  for (const owner of owners.slice(0, 11)) {
    // oxlint-disable-next-line no-await-in-loop
    const { id: tagId } = await rpc.tags.create({ name: `Tag ${owner}` });
    // oxlint-disable-next-line no-await-in-loop
    await rpc.tags.assign({ githubRepoId: owner * 100, tagId });
  }

  const summary = await countsOf(app, await connect(withTags));
  assert.equal(summary.total, 120);
  assert.equal(summary.untagged, 109);
  assert.deepEqual(summary.languages, [{ language: "TypeScript", count: 120 }]);
  assert.deepEqual(
    summary.topOwners,
    [15, 14, 13, 12, 11, 10, 9, 8, 7, 6].map((owner) => ({
      ownerLogin: `owner-${owner}`,
      count: owner,
    }))
  );
  assert.ok(Array.isArray(summary.topTags));
  assert.equal(summary.topTags.length, 10);
});

const time = z.iso.datetime().nullable();

const freshnessSchema = z.object({
  total: z.number(),
  lastSyncStatus: z.enum(["complete", "partial", "never"]),
  lastSyncedAt: time,
  lastCompleteSyncAt: time,
});

/** What the agent learns about the user's syncs, with the visible total. */
async function freshness(app: Miniflare, token: string) {
  return freshnessSchema.parse(await summarize(app, token));
}

function timeOf(value: string | null) {
  assert.ok(value, "Expected a time");

  return Date.parse(value);
}

void test("partial and failed syncs keep the time of the last complete one", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const startedAt = Date.now();
  const owner = await alice(starred(1, "acme/one"), starred(2, "acme/two"));
  const token = await owner.connect();

  const complete = await freshness(app, token);
  assert.equal(complete.total, 2);
  assert.equal(complete.lastSyncStatus, "complete");
  assert.ok(timeOf(complete.lastSyncedAt) >= startedAt);
  assert.ok(timeOf(complete.lastSyncedAt) <= Date.now());
  assert.equal(complete.lastCompleteSyncAt, complete.lastSyncedAt);

  owner.fail();
  await assert.rejects(syncAfterCooldown(owner.rpc), { status: 500 });
  assert.deepEqual(await freshness(app, token), complete);

  // A partial sync adds what it saw and removes nothing.
  owner.star(starred(3, "acme/three", { is_template: null }));
  const { partial: incomplete } = await syncAfterCooldown(owner.rpc);
  assert.equal(incomplete, true);

  const partial = await freshness(app, token);
  assert.equal(partial.total, 3);
  assert.equal(partial.lastSyncStatus, "partial");
  assert.ok(timeOf(partial.lastSyncedAt) > timeOf(complete.lastSyncedAt));
  assert.equal(partial.lastCompleteSyncAt, complete.lastSyncedAt);

  owner.fail();
  await assert.rejects(syncAfterCooldown(owner.rpc), { status: 500 });
  assert.deepEqual(await freshness(app, token), partial);

  // Unstarring everything is a complete sync with an empty library.
  owner.star();
  await syncAfterCooldown(owner.rpc);
  const empty = await freshness(app, token);
  assert.equal(empty.total, 0);
  assert.equal(empty.lastSyncStatus, "complete");
  assert.ok(timeOf(empty.lastSyncedAt) > timeOf(partial.lastSyncedAt));
  assert.equal(empty.lastCompleteSyncAt, empty.lastSyncedAt);
});

void test("an agent can tell an empty library from one that never synced", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const owner = await alice(starred(1, "vault/plans", secret));

  // Everything is hidden from this agent, but the sync did happen.
  const hidden = await freshness(app, await owner.connect());
  assert.equal(hidden.total, 0);
  assert.equal(hidden.lastSyncStatus, "complete");
  timeOf(hidden.lastSyncedAt);

  const { cookie } = await signIn(app, canonical, githubCode(secondGithub));
  const client = await registerClient(app);
  const newcomer = await approve(app, client, cookie, withTags);

  assert.deepEqual(await summarize(app, newcomer.access_token), {
    total: 0,
    visibility: { public: 0 },
    languages: [],
    topOwners: [],
    topTags: [],
    untagged: 0,
    lastSyncStatus: "never",
    lastSyncedAt: null,
    lastCompleteSyncAt: null,
  });
});

// The default limits would refuse this many reads.
const unlimited = [{ requests: 100_000, seconds: 86_400 }];

void test("a summary read during a sync describes the library before or after it", async (t) => {
  const { app, alice } = await startLibraryWorker(t, {
    readLimits: { connection: unlimited, user: unlimited },
  });

  const go = { language: "Go" };
  const owner = await alice(starred(1, "acme/one"), starred(2, "acme/two"));
  const tag = await owner.rpc.tags.create({ name: "Space" });
  await owner.rpc.tags.assign({ githubRepoId: 1, tagId: tag.id });
  const token = await owner.connect(withTags);
  const before = await summarize(app, token);

  owner.star(...[2, 3, 4, 5].map((id) => starred(id, `orbit/repo-${id}`, go)));

  await delay(syncCooldownSeconds * 1000);

  // Start a read every few milliseconds, so that some overlap the commit.
  const [seen] = await Promise.all([
    Promise.all(
      Array.from({ length: 150 }, async (_, index) => {
        await delay(index * 2);

        return await summarize(app, token);
      })
    ),
    owner.rpc.stars.sync(),
  ]);

  const after = await summarize(app, token);
  assert.equal(after.total, 4);
  assert.equal(after.untagged, 4);
  assert.deepEqual(after.topTags, []);
  assert.notEqual(after.lastSyncedAt, before.lastSyncedAt);

  for (const summary of seen) {
    assert.deepEqual(
      summary,
      summary.lastSyncedAt === before.lastSyncedAt ? before : after
    );
  }
});
