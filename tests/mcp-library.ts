import assert from "node:assert/strict";
import { test } from "node:test";

import type { Miniflare } from "miniflare";
import { z } from "zod";

import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { callMcp, callTool, resultOf } from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

const everything = "stars:read stars:read:private tags:read";
const partial = { is_template: null };

const foundSchema = z.strictObject({
  repository: z.object({ syncedAt: z.string().optional() }).catchall(z.json()),
});

const errorSchema = z.strictObject({
  error: z.looseObject({ code: z.string(), message: z.string() }),
});

/** Look up a repository that this agent can read. */
async function getStar(
  app: Miniflare,
  token: string,
  repository: number | string,
  mode?: string
) {
  const { isError, body } = await callTool(app, token, "get_star", {
    repository,
    ...(mode && { mode }),
  });

  assert.equal(isError, false, JSON.stringify(body));

  return foundSchema.parse(body).repository;
}

/** Look up a repository and return why the agent cannot read it. */
async function getStarError(
  app: Miniflare,
  token: string,
  repository: number | string
) {
  const { isError, body } = await callTool(app, token, "get_star", {
    repository,
  });

  assert.equal(isError, true, JSON.stringify(body));

  return errorSchema.parse(body).error;
}

void test("an agent looks up a starred repository by name or GitHub ID", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const id = 9_007_199_254_740_991;
  const { connect } = await alice(starred(id, "acme/rocket"));
  const token = await connect();

  const { syncedAt, ...facts } = await getStar(app, token, "acme/rocket");

  assert.deepEqual(facts, {
    githubRepoId: id,
    name: "rocket",
    fullName: "acme/rocket",
    ownerLogin: "acme",
    htmlUrl: "https://github.com/acme/rocket",
    description: "A starred repository catalog.",
    language: "TypeScript",
    visibility: "public",
    isFork: false,
    isTemplate: false,
    isArchived: false,
    isMirror: false,
    isSponsorable: false,
    stargazersCount: 7,
    githubCreatedAt: "2025-06-18T04:45:00.000Z",
    starredAt: "2026-08-20T12:00:00.000Z",
  });

  assert.ok(Date.parse(syncedAt ?? "") <= Date.now());

  for (const reference of [id, String(id), "Acme/Rocket"]) {
    assert.deepEqual(
      // oxlint-disable-next-line no-await-in-loop
      await getStar(app, token, reference),
      { ...facts, syncedAt }
    );
  }
});

void test("two accounts reach only verified repositories covered by their grants", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t);
  const secret = { private: true, visibility: "private" };

  const kept = [
    starred(1, "acme/open"),
    starred(2, "acme/secret", secret),
    starred(3, "acme/internal", { private: true, visibility: "internal" }),
    starred(4, "acme/unreported", { visibility: undefined }),
    starred(5, "acme/contradictory", { private: true, visibility: "public" }),
    starred(6, "acme/legacy"),
  ];

  const owner = await alice(...kept, starred(7, "acme/unstarred"));
  owner.star(...kept);
  await syncAfterCooldown(owner.rpc);

  // Rows from before visibility was recorded have no value until a sync.
  const db = await app.getD1Database("DB");
  await db.exec("UPDATE star SET visibility = NULL WHERE github_repo_id = 6");

  const other = await bob(
    starred(2, "acme/secret", secret),
    starred(8, "other/open"),
    starred(9, "other/secret", secret)
  );

  const agents = [
    { token: await owner.connect(), readable: [1] },
    {
      token: await owner.connect("stars:read stars:read:private"),
      readable: [1, 2],
    },
    { token: await other.connect(), readable: [8] },
    { token: await other.connect(everything), readable: [2, 8, 9] },
  ];

  const names = [
    "acme/open",
    "acme/secret",
    "acme/internal",
    "acme/unreported",
    "acme/contradictory",
    "acme/legacy",
    "acme/unstarred",
    "other/open",
    "other/secret",
  ];

  await Promise.all(
    agents.map(async ({ token, readable }) => {
      const missing = await getStarError(app, token, 404);
      assert.equal(missing.code, "not_found");
      assert.deepEqual(await getStarError(app, token, "acme/none"), missing);

      await Promise.all(
        names.map(async (name, index) => {
          const id = index + 1;

          if (readable.includes(id)) {
            const byName = await getStar(app, token, name);
            assert.equal(byName.githubRepoId, id);
            assert.deepEqual(await getStar(app, token, id), byName);
          } else {
            // Nothing tells the agent that a hidden repository exists.
            assert.deepEqual(await getStarError(app, token, name), missing);
            assert.deepEqual(await getStarError(app, token, id), missing);
          }
        })
      );
    })
  );
});

void test("an ambiguous name asks for an ID without revealing hidden matches", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const secret = { private: true, visibility: "private" };

  // A partial sync keeps the entry of a repository GitHub no longer lists,
  // even after others have taken its name.
  const { connect, rpc, star } = await alice(starred(1, "acme/reused", secret));
  const reader = await connect("stars:read stars:read:private");
  const publicReader = await connect();

  star(starred(2, "acme/reused", { ...partial, description: "Second" }));
  const sync = await syncAfterCooldown(rpc);
  assert.equal(sync.partial, true);

  const { code, candidates } = await getStarError(app, reader, "acme/reused");
  assert.equal(code, "ambiguous_repository");

  assert.deepEqual(
    z
      .array(z.object({ githubRepoId: z.number() }))
      .parse(candidates)
      .map(({ githubRepoId }) => githubRepoId)
      .toSorted((a, b) => a - b),
    [1, 2]
  );

  const chosen = await getStar(app, reader, 1);
  assert.equal(chosen.visibility, "private");

  const only = await getStar(app, publicReader, "acme/reused");
  assert.equal(only.githubRepoId, 2);
});

void test("a transferred repository keeps its ID and tags once the user syncs", async (t) => {
  const { app, alice, requests } = await startLibraryWorker(t);
  const { connect, rpc, star } = await alice(starred(1, "acme/rocket"));
  const token = await connect(everything);
  const tag = await rpc.tags.create({ name: "Space" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: tag.id });
  const before = await getStar(app, token, 1);
  const library = await rpc.stars.list({});

  star(starred(1, "orbit/rocket", { stargazers_count: 8 }));
  const sent = requests.length;

  // The agent keeps reading the last manual sync and never starts another.
  assert.deepEqual(await getStar(app, token, "acme/rocket"), before);
  const missing = await getStarError(app, token, "orbit/rocket");
  assert.equal(missing.code, "not_found");
  assert.equal(requests.length, sent);
  assert.deepEqual(await rpc.stars.list({}), library);

  await syncAfterCooldown(rpc);
  const after = await getStar(app, token, "orbit/rocket");
  assert.ok(after.syncedAt && before.syncedAt);
  assert.ok(after.syncedAt > before.syncedAt);

  assert.deepEqual(after, {
    ...before,
    fullName: "orbit/rocket",
    ownerLogin: "orbit",
    htmlUrl: "https://github.com/orbit/rocket",
    stargazersCount: 8,
    syncedAt: after.syncedAt,
    tags: [{ id: tag.id, name: "Space" }],
  });
  assert.deepEqual(await getStarError(app, token, "acme/rocket"), missing);
});

void test("response modes limit fields and tags need permission", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const { connect, rpc } = await alice(starred(1, "acme/rocket"));
  const tag = await rpc.tags.create({ name: "Space" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: tag.id });

  const starsOnly = await connect();
  const withTags = await connect("stars:read tags:read");

  const compact = {
    githubRepoId: 1,
    fullName: "acme/rocket",
    description: "A starred repository catalog.",
    language: "TypeScript",
    stargazersCount: 7,
  };

  const tags = [{ id: tag.id, name: "Space" }];

  assert.deepEqual(await getStar(app, starsOnly, 1, "compact"), compact);
  assert.deepEqual(await getStar(app, withTags, 1, "compact"), {
    ...compact,
    tags,
  });

  for (const token of [starsOnly, withTags]) {
    // oxlint-disable-next-line no-await-in-loop
    assert.deepEqual(await getStar(app, token, 1, "ids"), { githubRepoId: 1 });
  }

  const tagged = await getStar(app, withTags, 1);
  assert.deepEqual(tagged.tags, tags);
  assert.equal(Object.hasOwn(await getStar(app, starsOnly, 1), "tags"), false);

  await rpc.tags.unassign({ githubRepoId: 1, tagId: tag.id });
  const untagged = await getStar(app, withTags, 1);
  assert.deepEqual(untagged.tags, []);
});

void test("facts GitHub did not report stay unknown", async (t) => {
  const { app, alice } = await startLibraryWorker(t);

  const { connect } = await alice(
    starred(1, "acme/vague", {
      ...partial,
      mirror_url: undefined,
      created_at: null,
      description: null,
      language: null,
    })
  );

  const { isTemplate, isMirror, githubCreatedAt, description, language } =
    await getStar(app, await connect(), 1);

  assert.deepEqual(
    { isTemplate, isMirror, githubCreatedAt, description, language },
    {
      isTemplate: null,
      isMirror: null,
      githubCreatedAt: null,
      description: null,
      language: null,
    }
  );
});

void test("invalid input and failures use the same error shape and reveal nothing", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const { connect } = await alice(starred(1, "acme/rocket"));
  const token = await connect(everything);

  const invalid: JsonObject[] = [
    {},
    { repository: "rocket" },
    { repository: "9007199254740993" },
    { repository: -1 },
    { repository: 1, mode: "everything" },
    { repository: 1, visibility: "private" },
  ];

  for (const input of invalid) {
    // oxlint-disable-next-line no-await-in-loop
    const { isError, body } = await callTool(app, token, "get_star", input);
    assert.equal(isError, true, JSON.stringify(input));
    assert.equal(errorSchema.parse(body).error.code, "invalid_input");
  }

  const db = await app.getD1Database("DB");
  await db.exec("ALTER TABLE star RENAME COLUMN full_name TO moved");

  assert.deepEqual(await getStarError(app, token, "acme/rocket"), {
    code: "internal_error",
    message: "Hoshino could not complete this request. Try again later.",
  });
});

void test("agents can discover how to call get_star", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const { connect } = await alice();
  const { tools } = await resultOf(await callMcp(app, await connect()));

  const tool = z
    .array(z.looseObject({ name: z.string() }))
    .parse(tools)
    .find(({ name }) => name === "get_star");

  assert.partialDeepStrictEqual(tool, {
    annotations: { readOnlyHint: true },
    inputSchema: {
      type: "object",
      required: ["repository"],
      properties: {
        mode: { enum: ["compact", "full", "ids"], default: "full" },
      },
    },
    outputSchema: { type: "object", required: ["repository"] },
  });
});
