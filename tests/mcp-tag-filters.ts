import assert from "node:assert/strict";
import { test } from "node:test";

import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import { idsOf, search, searchError } from "./fixtures/agent-search.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { callTool, registerClient } from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

const secret = { private: true, visibility: "private" };
const withTags = "stars:read tags:read";

void test("an agent with tag reading lists the owner's complete catalog", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t);

  const owner = await alice(
    starred(1, "acme/open"),
    starred(2, "vault/plans", secret)
  );

  const other = await bob(starred(1, "acme/open"));

  const space = await owner.rpc.tags.create({ name: "Space" });
  const hidden = await owner.rpc.tags.create({ name: "Classified" });
  const unused = await owner.rpc.tags.create({ name: "Later" });
  await owner.rpc.tags.assign({ githubRepoId: 1, tagId: space.id });
  await owner.rpc.tags.assign({ githubRepoId: 2, tagId: hidden.id });
  const namesake = await other.rpc.tags.create({ name: "space" });

  // Nothing but IDs and names, so a hidden assignment looks like no assignment.
  const reader = await owner.connect(withTags);
  const catalog = await callTool(app, reader, "list_tags");
  assert.deepEqual(catalog, {
    isError: false,
    body: { tags: [hidden, unused, space] },
  });

  const others = await callTool(
    app,
    await other.connect(withTags),
    "list_tags"
  );

  assert.deepEqual(others.body, { tags: [namesake] });

  const choices = await callTool(app, reader, "list_filters");
  assert.deepEqual(choices.body.tags, [hidden, unused, space]);
  assert.deepEqual(choices.body.ownerLogin, ["acme"]);

  const starsOnly = await owner.connect();
  const withoutTags = await callTool(app, starsOnly, "list_filters");
  assert.equal(withoutTags.isError, false);
  assert.doesNotMatch(JSON.stringify(withoutTags.body), /tag/iu);

  const denied = await callTool(app, starsOnly, "list_tags");
  assert.equal(denied.isError, true);
  assert.match(JSON.stringify(denied.body), /permission_required.*tags:read/u);
  assert.doesNotMatch(JSON.stringify(denied.body), /Space|Classified|Later/u);
});

void test("tag filters match what the web finds among readable repositories", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t);
  const go = { language: "Go" };

  // Internal and unknown visibility are left out, because the web also shows
  // those and no agent does.
  const kept = [
    starred(1, "acme/tagged", go),
    starred(2, "vault/tagged", secret),
    starred(3, "acme/both"),
    starred(4, "acme/other", go),
    starred(5, "acme/bare", go),
    starred(6, "vault/bare", secret),
  ];

  const owner = await alice(...kept, starred(7, "gone/tagged"));
  const other = await bob(starred(1, "acme/tagged"), starred(5, "acme/bare"));
  const { rpc } = owner;

  const space = await rpc.tags.create({ name: "Space" });
  const tools = await rpc.tags.create({ name: "Dev Tools" });
  const unused = await rpc.tags.create({ name: "Later" });

  const assignments: [number, { id: string }][] = [
    ...[1, 2, 3, 7].map((id): [number, typeof space] => [id, space]),
    [3, tools],
    [4, tools],
  ];

  for (const [githubRepoId, { id: tagId }] of assignments) {
    // oxlint-disable-next-line no-await-in-loop
    await rpc.tags.assign({ githubRepoId, tagId });
  }

  const namesake = await other.rpc.tags.create({ name: "space" });
  await other.rpc.tags.assign({ githubRepoId: 5, tagId: namesake.id });

  owner.star(...kept);
  await syncAfterCooldown(rpc);

  const reader = await owner.connect(withTags);

  const privateReader = await owner.connect(
    "stars:read stars:read:private tags:read"
  );

  type WebSelection = NonNullable<Parameters<typeof rpc.stars.list>[0]>;

  const cases: [JsonObject, WebSelection, number[]][] = [
    [{ tags: ["Space"] }, { tagIds: [space.id] }, [3, 2, 1]],
    [{ tags: [space.id] }, { tagIds: [space.id] }, [3, 2, 1]],
    [{ tags: [" sPACE ", space.id] }, { tagIds: [space.id] }, [3, 2, 1]],
    [
      { tags: ["space", tools.id] },
      { tagIds: [space.id, tools.id] },
      [4, 3, 2, 1],
    ],
    [{ tags: ["Later"] }, { tagIds: [unused.id] }, []],
    [{ untagged: true }, { includeUntagged: true }, [6, 5]],
    [
      { tags: ["dev tools"], untagged: true },
      { tagIds: [tools.id], includeUntagged: true },
      [6, 5, 4, 3],
    ],
    [
      { tags: ["Dev Tools"], untagged: true, languages: ["Go"] },
      { tagIds: [tools.id], includeUntagged: true, languages: ["Go"] },
      [5, 4],
    ],
    [
      { tags: ["Space"], ownerLogin: "vault", search: "TAGGED" },
      { tagIds: [space.id], ownerLogin: "vault", search: "TAGGED" },
      [2],
    ],
  ];

  await Promise.all(
    cases.map(async ([filters, web, expected]) => {
      const label = JSON.stringify(filters);

      const [everything, publicOnly, onWeb, publicOnWeb] = await Promise.all([
        search(app, privateReader, { filters }),
        search(app, reader, { filters }),
        rpc.stars.list(web),
        rpc.stars.list({ ...web, isPublic: true }),
      ]);

      const open = expected.filter((id) => id !== 2 && id !== 6);
      assert.deepEqual(idsOf(everything), expected, label);
      assert.equal(everything.total, expected.length, label);
      assert.deepEqual(idsOf({ repositories: onWeb.items }), expected, label);
      assert.equal(onWeb.total, expected.length, label);
      assert.deepEqual(idsOf(publicOnly), open, label);
      assert.equal(publicOnly.total, open.length, label);
      assert.deepEqual(idsOf({ repositories: publicOnWeb.items }), open, label);
      assert.equal(publicOnWeb.total, open.length, label);
    })
  );

  // The same name means another tag in another library.
  const stranger = await other.connect(withTags);
  const theirs = await search(app, stranger, { filters: { tags: ["Space"] } });
  assert.deepEqual([idsOf(theirs), theirs.total], [[5], 1]);
});

void test("a tag that does not resolve is an error and never narrows or widens a search", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t);
  const { connect, rpc } = await alice(starred(1, "acme/open"));
  const other = await bob(starred(1, "acme/open"));
  const foreign = await other.rpc.tags.create({ name: "Secret plan" });
  const space = await rpc.tags.create({ name: "Space" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: space.id });

  const token = await connect(withTags);

  const { code, message, unknownTags } = await searchError(app, token, {
    filters: {
      tags: ["Spcae", "space", foreign.id, foreign.name],
      untagged: true,
    },
  });

  assert.equal(code, "tag_not_found");
  assert.match(message, /list_tags/u);
  assert.deepEqual(unknownTags, ["Spcae", foreign.id, foreign.name]);

  // Each of these could mean something else than ignoring the filter.
  const unclear: JsonObject[] = [
    { tags: [] },
    { tags: [" "] },
    { tags: "Space" },
    { untagged: false },
    { tagIds: [space.id] },
    { includeUntagged: true },
  ];

  for (const filters of unclear) {
    // oxlint-disable-next-line no-await-in-loop
    const error = await searchError(app, token, { filters });
    assert.equal(error.code, "invalid_input", JSON.stringify(filters));
  }
});

void test("without tag reading, tag filters are refused alike for every tag", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const { connect, rpc } = await alice(starred(1, "acme/open"));
  const space = await rpc.tags.create({ name: "Space" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: space.id });

  const token = await connect("stars:read stars:read:private");

  const tagFilters: JsonObject[] = [
    { tags: ["Space"] },
    { tags: [space.id] },
    { tags: ["Missing"] },
    { untagged: true },
    { tags: ["Missing"], untagged: true },
  ];

  const errors = await Promise.all(
    tagFilters.map(
      async (filters) => await searchError(app, token, { filters })
    )
  );

  assert.equal(errors[0]?.code, "permission_required");
  assert.match(errors[0].message, /tags:read/u);

  for (const error of errors) {
    assert.deepEqual(error, errors[0]);
  }
});

void test("a tag ID wins over another tag that uses it as its name", async (t) => {
  const { app, alice } = await startLibraryWorker(t);

  const { connect, rpc } = await alice(
    starred(1, "acme/one"),
    starred(2, "acme/two")
  );

  const first = await rpc.tags.create({ name: "First" });
  const imitation = await rpc.tags.create({ name: first.id });
  await rpc.tags.assign({ githubRepoId: 1, tagId: first.id });
  await rpc.tags.assign({ githubRepoId: 2, tagId: imitation.id });

  const token = await connect(withTags);

  const [byFirst, byImitation] = await Promise.all(
    [first.id, imitation.id].map(
      async (tag) => await search(app, token, { filters: { tags: [tag] } })
    )
  );

  assert.deepEqual(byFirst && idsOf(byFirst), [1]);
  assert.deepEqual(byImitation && idsOf(byImitation), [2]);
});

void test("a changed set of matches ends a tag search instead of skipping or miscounting", async (t) => {
  const { app, alice } = await startLibraryWorker(t);

  const { connect, rpc } = await alice(
    ...[1, 2, 3, 4, 5, 6].map((id) => starred(id, `acme/repo-${id}`))
  );

  const space = await rpc.tags.create({ name: "Space" });
  const later = await rpc.tags.create({ name: "Later" });
  const token = await connect(withTags);

  const assign = async (githubRepoId: number, { id: tagId } = space) => {
    await rpc.tags.assign({ githubRepoId, tagId });
  };

  const unassign = async (githubRepoId: number) => {
    await rpc.tags.unassign({ githubRepoId, tagId: space.id });
  };

  const untagged = { filters: { untagged: true }, limit: 2 };
  const tagged = { filters: { tags: ["Space"] }, limit: 1 };

  /** Read a page, change tags and return the answer to its cursor. */
  const interrupt = async (query: JsonObject, change: () => Promise<void>) => {
    const { nextCursor } = await search(app, token, query);
    assert.ok(nextCursor);
    await change();

    return await searchError(app, token, { ...query, cursor: nextCursor });
  };

  // The usual case: the agent tags the page it has just read.
  const own = await interrupt(untagged, async () => {
    await assign(6);
    await assign(5);
  });

  assert.equal(own.code, "invalid_cursor");
  assert.match(own.message, /without a cursor/u);
  assert.match(own.message, /tag/u);

  const rest = await search(app, token, untagged);
  assert.deepEqual([idsOf(rest), rest.total], [[4, 3], 4]);

  // Now 6 and 5 have the tag. Each change keeps or restores the count, or
  // concerns a repository the agent has already passed.
  const changes: [JsonObject, () => Promise<void>][] = [
    [
      untagged,
      async () => {
        await unassign(6);
      },
    ],
    [
      untagged,
      async () => {
        await Promise.all([assign(6), unassign(5)]);
      },
    ],
    [
      untagged,
      async () => {
        await assign(1, later);
      },
    ],
    [
      untagged,
      async () => {
        await rpc.tags.delete({ tagId: later.id });
      },
    ],
    [
      { filters: { tags: ["Space"], untagged: true }, limit: 1 },
      async () => {
        await assign(3, await rpc.tags.create({ name: "Other" }));
      },
    ],
    [
      untagged,
      async () => {
        await assign(5);
      },
    ],
  ];

  for (const [index, [query, change]] of changes.entries()) {
    // oxlint-disable-next-line no-await-in-loop
    assert.deepEqual(await interrupt(query, change), own, `change ${index}`);
  }

  // 6 and 5 again. Swap one that was not returned yet for another.
  assert.deepEqual(
    await interrupt(tagged, async () => {
      await unassign(5);
      await assign(1);
    }),
    own
  );
});

void test("tag changes outside the matches keep a tag search going", async (t) => {
  const { app, alice } = await startLibraryWorker(t);

  const { connect, rpc } = await alice(
    starred(1, "acme/one"),
    starred(2, "acme/two"),
    starred(3, "acme/go", { language: "Go" }),
    starred(4, "vault/plans", secret),
    starred(5, "acme/bare"),
    starred(6, "acme/plain")
  );

  const space = await rpc.tags.create({ name: "Space" });
  const later = await rpc.tags.create({ name: "Later" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: space.id });
  await rpc.tags.assign({ githubRepoId: 2, tagId: space.id });

  const token = await connect(withTags);

  const byTag = {
    filters: { tags: [space.id], languages: ["TypeScript"] },
    limit: 1,
  };

  const byAbsence = {
    filters: { untagged: true, languages: ["TypeScript"] },
    limit: 1,
  };

  const first = await search(app, token, byTag);
  const firstBare = await search(app, token, byAbsence);
  assert.deepEqual([idsOf(first), first.total], [[2], 2]);
  assert.deepEqual([idsOf(firstBare), firstBare.total], [[6], 2]);

  // A cursor that ended here would report a change in a hidden repository.
  await rpc.tags.assign({ githubRepoId: 4, tagId: space.id });
  // Another filter excludes this one, and the last already matched.
  await rpc.tags.assign({ githubRepoId: 3, tagId: space.id });
  await rpc.tags.assign({ githubRepoId: 1, tagId: later.id });
  await rpc.tags.rename({ tagId: space.id, name: "Orbit" });

  const second = await search(app, token, {
    ...byTag,
    cursor: first.nextCursor,
  });

  const secondBare = await search(app, token, {
    ...byAbsence,
    cursor: firstBare.nextCursor,
  });

  assert.deepEqual([idsOf(second), second.total], [[1], 2]);
  assert.equal(second.nextCursor, null);
  assert.deepEqual(
    second.repositories[0]?.tags,
    [
      { id: later.id, name: "Later" },
      { id: space.id, name: "Orbit" },
    ].toSorted((a, b) => (a.id < b.id ? -1 : 1))
  );
  assert.deepEqual([idsOf(secondBare), secondBare.total], [[5], 2]);
});

void test("a tag that is renamed, replaced or deleted never changes what a cursor means", async (t) => {
  const { app, alice } = await startLibraryWorker(t);

  const { connect, rpc } = await alice(
    ...[1, 2, 3].map((id) => starred(id, `acme/repo-${id}`))
  );

  const space = await rpc.tags.create({ name: "Space" });
  const orbit = await rpc.tags.create({ name: "Orbit" });

  for (const githubRepoId of [1, 2, 3]) {
    for (const { id: tagId } of [space, orbit]) {
      // oxlint-disable-next-line no-await-in-loop
      await rpc.tags.assign({ githubRepoId, tagId });
    }
  }

  const client = await registerClient(app);
  const token = await connect(withTags, client);
  const byName = { filters: { tags: ["Space"] }, limit: 1 };
  const byId = { filters: { tags: [space.id] }, limit: 1 };
  const { nextCursor: cursor } = await search(app, token, byName);
  assert.ok(cursor);

  await rpc.tags.rename({ tagId: space.id, name: "Rockets" });
  const renamed = await searchError(app, token, { ...byName, cursor });
  assert.equal(renamed.code, "tag_not_found");

  // The new owner of the name has the same repositories, but is another tag.
  await rpc.tags.rename({ tagId: orbit.id, name: "Space" });
  const replaced = await searchError(app, token, { ...byName, cursor });
  assert.equal(replaced.code, "invalid_cursor");

  const next = await search(app, token, { ...byId, cursor });
  assert.deepEqual([idsOf(next), next.total], [[2], 3]);

  await rpc.tags.delete({ tagId: space.id });
  const deleted = await searchError(app, token, { ...byId, cursor });
  assert.equal(deleted.code, "tag_not_found");

  // Losing the permission says nothing about the tag any more.
  await connect("stars:read", client);
  const denied = await searchError(app, token, { ...byId, cursor });
  assert.equal(denied.code, "permission_required");
  assert.equal(denied.unknownTags, undefined);
});
