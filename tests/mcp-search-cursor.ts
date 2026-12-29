import assert from "node:assert/strict";
import { test } from "node:test";

import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import { idsOf, search, searchError } from "./fixtures/agent-search.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { registerClient } from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

const secret = { private: true, visibility: "private" };
const withPrivate = "stars:read stars:read:private";

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, index) => from + index);

const open = (...ids: number[]) =>
  ids.map((id) => starred(id, `acme/repo-${id}`));

const stars = (count: number) => (id: number) => id % 3 === count;

const created = (group: number) => (id: number) =>
  Math.floor(id / 80) === group;

void test("cursors page through a large library of ties without gaps or repeats", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const size = 230;

  // Three star counts, two creation dates and one starred time, so every page
  // boundary falls between repositories that only their ID can order.
  const { connect, rpc } = await alice(
    ...range(1, size).map((id) =>
      starred(id, `acme/repo-${id}`, {
        stargazers_count: id % 3,
        created_at: [null, "2020-01-01T00:00:00Z", "2021-01-01T00:00:00Z"][
          Math.floor(id / 80)
        ],
      })
    )
  );

  const token = await connect();

  const ascending = range(1, size);
  const newest = ascending.toReversed();

  const orders = {
    starred: newest,
    "stars-desc": [2, 1, 0].flatMap((count) => newest.filter(stars(count))),
    "stars-asc": [0, 1, 2].flatMap((count) => ascending.filter(stars(count))),
    "created-desc": [2, 1, 0].flatMap((group) => newest.filter(created(group))),
    "created-asc": [1, 2, 0].flatMap((group) =>
      ascending.filter(created(group))
    ),
  };

  /** Follow cursors to the end and return the size of each page and its IDs. */
  const walk = async (args: JsonObject) => {
    const sizes: number[] = [];
    const seen: number[] = [];
    let cursor: string | null = null;

    do {
      // oxlint-disable-next-line no-await-in-loop
      const page = await search(app, token, {
        ...args,
        ...(cursor && { cursor }),
      });

      assert.equal(page.hasMore, page.nextCursor !== null);
      sizes.push(page.repositories.length);
      seen.push(...idsOf(page));
      cursor = page.nextCursor;
      assert.ok(seen.length <= page.total);
      assert.equal(seen.length === page.total, cursor === null);
    } while (cursor);

    return { sizes, seen };
  };

  await Promise.all(
    Object.entries(orders).map(async ([sort, expected]) => {
      assert.deepEqual(
        await walk({ sort, mode: "ids", limit: 100 }),
        { sizes: [100, 100, 30], seen: expected },
        sort
      );
    })
  );

  // The last page is full, so there is no empty page after it.
  assert.deepEqual(await walk({ filters: { search: "repo-1" }, limit: 37 }), {
    sizes: [37, 37, 37],
    seen: newest.filter((id) => String(id).startsWith("1")),
  });

  const first = await search(app, token);
  assert.equal(first.repositories.length, 25);
  assert.equal(first.total, size);

  const web = await rpc.stars.list({ page: 2 });
  const second = await search(app, token, { cursor: first.nextCursor });
  assert.deepEqual(
    idsOf(second),
    web.items.map(({ githubRepoId }) => githubRepoId)
  );
});

void test("a cursor works only for the search and connection that returned it", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t);
  const owner = await alice(...open(1, 2, 3));
  const other = await bob(...open(1, 2, 3));
  const token = await owner.connect();

  const query = {
    filters: { languages: ["TypeScript", "Go"], isFork: false },
    sort: "created-desc",
    limit: 1,
  };

  const { nextCursor: cursor } = await search(app, token, query);
  assert.ok(cursor);

  // The amount and shape of the results are not part of the search.
  const rest = await search(app, token, {
    ...query,
    filters: { isFork: false, languages: ["Go", "TypeScript"] },
    limit: 2,
    mode: "full",
    cursor,
  });

  assert.deepEqual(idsOf(rest), [2, 1]);

  const reused: [string, JsonObject][] = [
    [token, { ...query, sort: "starred" }],
    [token, { ...query, filters: { isFork: false } }],
    [token, { ...query, filters: { ...query.filters, search: "repo" } }],
    [token, { ...query, filters: { ...query.filters, visibility: "public" } }],
    [await owner.connect(), query],
    [await other.connect(), query],
  ];

  const forged = Buffer.from(cursor, "base64url")
    .toString()
    .replace(/\d+/u, (digits) => String(Number(digits) + 1));

  const errors = await Promise.all([
    ...reused.map(
      async ([agent, args]) =>
        await searchError(app, agent, { ...args, cursor })
    ),
    ...[
      "",
      "next",
      cursor.slice(1),
      Buffer.from(forged).toString("base64url"),
    ].map(
      async (invalid) =>
        await searchError(app, token, { ...query, cursor: invalid })
    ),
  ]);

  assert.equal(errors[0]?.code, "invalid_cursor");

  // One answer for every cause, so an error describes nothing it should not.
  for (const error of errors) {
    assert.deepEqual(error, errors[0]);
  }
});

void test("changed permissions end a search instead of leaking or skipping", async (t) => {
  const { app, alice } = await startLibraryWorker(t);

  const { connect } = await alice(
    starred(1, "acme/open"),
    starred(2, "vault/plans", secret),
    starred(3, "acme/tool"),
    starred(4, "vault/keys", secret),
    starred(5, "acme/kit")
  );

  const client = await registerClient(app);

  const reader = await connect(withPrivate, client);
  const wide = await search(app, reader, { limit: 2 });
  assert.deepEqual([idsOf(wide), wide.total], [[5, 4], 5]);

  // The connection stays the same and its older token loses access as well.
  const narrowed = await connect("stars:read", client);

  for (const token of [reader, narrowed]) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await searchError(app, token, {
      limit: 2,
      cursor: wide.nextCursor,
    });

    assert.equal(code, "invalid_cursor");
  }

  const narrow = await search(app, narrowed, { limit: 2 });
  assert.deepEqual([idsOf(narrow), narrow.total], [[5, 3], 3]);

  // Continuing here would never return 4, which is now readable.
  const widened = await connect(withPrivate, client);

  const stale = await searchError(app, widened, {
    limit: 2,
    cursor: narrow.nextCursor,
  });

  assert.equal(stale.code, "invalid_cursor");

  // Tags only change the fields of a result, never which results there are.
  const tagged = await connect(`${withPrivate} tags:read`, client);
  const next = await search(app, tagged, { limit: 2, cursor: wide.nextCursor });
  assert.deepEqual(idsOf(next), [3, 2]);
  assert.deepEqual(next.repositories[0]?.tags, []);
});

void test("a sync ends a search and a tag change does not", async (t) => {
  const { app, alice } = await startLibraryWorker(t);

  const { connect, rpc, star } = await alice(
    starred(1, "acme/first", { stargazers_count: 30 }),
    starred(2, "acme/second", { stargazers_count: 20 }),
    starred(3, "acme/third", { stargazers_count: 10 })
  );

  const token = await connect("stars:read tags:read");
  const query = { sort: "stars-desc", limit: 1 };
  const first = await search(app, token, query);
  assert.deepEqual(idsOf(first), [1]);

  const tag = await rpc.tags.create({ name: "Space" });
  await rpc.tags.assign({ githubRepoId: 2, tagId: tag.id });

  const second = await search(app, token, {
    ...query,
    cursor: first.nextCursor,
  });

  assert.deepEqual(idsOf(second), [2]);
  assert.deepEqual(second.repositories[0]?.tags, [
    { id: tag.id, name: "Space" },
  ]);

  // The third repository overtakes the page the agent has already read.
  star(
    starred(1, "acme/first", { stargazers_count: 30 }),
    starred(2, "acme/second", { stargazers_count: 20 }),
    starred(3, "acme/third", { stargazers_count: 40 })
  );
  await syncAfterCooldown(rpc);

  const { code, message } = await searchError(app, token, {
    ...query,
    cursor: second.nextCursor,
  });

  assert.equal(code, "invalid_cursor");
  assert.match(message, /without a cursor/u);
  const restarted = await search(app, token, { ...query, limit: 3 });
  assert.deepEqual(idsOf(restarted), [3, 1, 2]);
});
