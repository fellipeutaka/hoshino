import assert from "node:assert/strict";
import { test } from "node:test";

import type { Miniflare } from "miniflare";

import { starred, startLibraryWorker } from "./fixtures/agent-library.ts";
import { idsOf, search, searchError } from "./fixtures/agent-search.ts";
import { syncAfterCooldown } from "./fixtures/app-session.ts";
import { callTool } from "./fixtures/mcp-client.ts";
import type { JsonObject } from "./fixtures/mcp-client.ts";

void test("an agent searches recent stars with compact results by default", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const older = "2020-01-01T00:00:00Z";

  const { connect, rpc } = await alice(
    { ...starred(3, "acme/old"), starred_at: older },
    starred(1, "acme/rocket"),
    starred(2, "acme/engine")
  );

  const tag = await rpc.tags.create({ name: "Space" });
  await rpc.tags.assign({ githubRepoId: 1, tagId: tag.id });

  const rocket = {
    githubRepoId: 1,
    fullName: "acme/rocket",
    description: "A starred repository catalog.",
    language: "TypeScript",
    stargazersCount: 7,
  };

  const page = await search(app, await connect());
  assert.deepEqual(idsOf(page), [2, 1, 3]);
  assert.deepEqual(page.repositories[1], rocket);
  assert.deepEqual(
    { ...page, repositories: [] },
    { repositories: [], total: 3, hasMore: false, nextCursor: null }
  );

  const tagged = await search(app, await connect("stars:read tags:read"));
  assert.deepEqual(tagged.repositories[1], {
    ...rocket,
    tags: [{ id: tag.id, name: "Space" }],
  });

  // The other modes return what a lookup of the same repository does.
  const reader = await connect("stars:read tags:read");
  const lookup = await callTool(app, reader, "get_star", { repository: 1 });
  const full = await search(app, reader, { mode: "full" });
  assert.deepEqual(full.repositories[1], lookup.body.repository);
  const ids = await search(app, reader, { mode: "ids" });
  assert.deepEqual(
    ids.repositories,
    [2, 1, 3].map((githubRepoId) => ({ githubRepoId }))
  );
});

const secret = { private: true, visibility: "private" };
const withPrivate = "stars:read stars:read:private";

// Everything here is public or private, so an agent with both permissions
// reads the same library as its owner.
const catalog = [
  starred(1, "acme/rocket", {
    description: "\u00C9toile launcher",
    stargazers_count: 5,
  }),
  starred(2, "acme/engine", {
    fork: true,
    language: "Rust",
    stargazers_count: 5,
    created_at: "2020-01-01T00:00:00Z",
  }),
  starred(3, "orbit/Rocket-docs", {
    ...secret,
    archived: true,
    language: null,
    stargazers_count: 9,
    created_at: null,
  }),
  starred(4, "orbit/kit", {
    is_template: true,
    sponsorable: true,
    language: "Go",
    stargazers_count: 0,
    created_at: null,
  }),
  // GitHub did not say whether this one is a template.
  starred(5, "acme/copy", {
    is_template: null,
    mirror_url: "https://example.com/copy.git",
    created_at: "2020-01-01T00:00:00Z",
  }),
];

void test("agents and the web app get the same repositories for the same filters", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const { connect, rpc } = await alice(...catalog);
  const token = await connect(withPrivate);

  type WebSelection = NonNullable<Parameters<typeof rpc.stars.list>[0]>;

  const compare = async (
    filters: JsonObject,
    web: WebSelection,
    expected: number[],
    sort?: WebSelection["sort"]
  ) => {
    const [agent, owner] = await Promise.all([
      search(app, token, { filters, ...(sort && { sort }) }),
      rpc.stars.list({ ...web, sort }),
    ]);

    const label = JSON.stringify({ filters, sort });
    assert.deepEqual(idsOf(agent), expected, label);
    assert.equal(agent.total, expected.length, label);
    assert.deepEqual(
      owner.items.map(({ githubRepoId }) => githubRepoId),
      expected,
      label
    );
    assert.equal(owner.total, expected.length, label);
  };

  const same: [JsonObject & WebSelection, number[]][] = [
    [{}, [5, 4, 3, 2, 1]],
    [{ search: " ROCKET " }, [3, 1]],
    [{ search: "\u00E9toile" }, [1]],
    [{ search: "100%" }, []],
    [{ ownerLogin: "orbit" }, [4, 3]],
    [{ ownerLogin: "orb" }, []],
    [{ languages: ["Go", "Rust"] }, [4, 2]],
    [{ languages: [] }, [5, 4, 3, 2, 1]],
    [{ isFork: true }, [2]],
    [{ isFork: false }, [5, 4, 3, 1]],
    [{ isSource: true }, [5, 4, 3, 1]],
    [{ isSource: false }, [2]],
    [{ isTemplate: true }, [4]],
    [{ isTemplate: false }, [3, 2, 1]],
    [{ isArchived: true }, [3]],
    [{ isArchived: false }, [5, 4, 2, 1]],
    [{ isMirror: true }, [5]],
    [{ isMirror: false }, [4, 3, 2, 1]],
    [{ isSponsorable: true }, [4]],
    [{ isSponsorable: false }, [5, 3, 2, 1]],
    [
      {
        search: "o",
        ownerLogin: "acme",
        languages: ["TypeScript", "Rust"],
        isFork: false,
        isTemplate: false,
      },
      [1],
    ],
    [{ isFork: true, isSource: true }, []],
  ];

  await Promise.all([
    ...same.map(async ([filters, expected]) => {
      await compare(filters, filters, expected);
    }),
    compare({ visibility: "private" }, { isPrivate: true }, [3]),
    compare({ visibility: "public" }, { isPublic: true }, [5, 4, 2, 1]),
    compare({}, {}, [3, 5, 2, 1, 4], "stars-desc"),
    compare({}, {}, [4, 1, 2, 5, 3], "stars-asc"),
    compare({}, {}, [1, 5, 2, 4, 3], "created-desc"),
    compare({}, {}, [2, 5, 1, 3, 4], "created-asc"),
  ]);
});

void test("unsupported filters are errors and never widen a search", async (t) => {
  const { app, alice } = await startLibraryWorker(t);
  const { connect } = await alice(...catalog);
  const token = await connect("stars:read tags:read");

  const tagFilters: JsonObject[] = [
    { tagIds: ["tag"] },
    { tags: ["Space"] },
    { includeUntagged: true },
    { untagged: true, isFork: false },
  ];

  for (const filters of tagFilters) {
    // oxlint-disable-next-line no-await-in-loop
    const { code, message } = await searchError(app, token, { filters });
    assert.equal(code, "invalid_input");
    assert.match(message, /filtering by tag is not available yet/iu);
  }

  const invalid: JsonObject[] = [
    { filters: { language: "Go" } },
    { filters: { isInternal: false } },
    { filters: { visibility: "internal" } },
    { filters: { isFork: "no" } },
    { ownerLogin: "acme" },
    { sort: "name" },
    { limit: 0 },
    { limit: 101 },
    { mode: "everything" },
  ];

  for (const args of invalid) {
    // oxlint-disable-next-line no-await-in-loop
    const { code } = await searchError(app, token, args);
    assert.equal(code, "invalid_input", JSON.stringify(args));
  }

  // An empty page would read as "there are no private repositories".
  const denied = await searchError(app, token, {
    filters: { visibility: "private" },
  });

  assert.equal(denied.code, "permission_required");
  assert.match(denied.message, /stars:read:private/u);
});

/** Read the filter values this agent can use. */
async function listFilters(app: Miniflare, token: string) {
  const { isError, body } = await callTool(app, token, "list_filters");
  assert.equal(isError, false, JSON.stringify(body));
  const { attributes, ...values } = body;

  assert.deepEqual(attributes, [
    "isFork",
    "isSource",
    "isTemplate",
    "isArchived",
    "isMirror",
    "isSponsorable",
  ]);

  return values;
}

void test("filter choices, totals and pages cover only what each agent can read", async (t) => {
  const { app, alice, bob } = await startLibraryWorker(t);

  const kept = [
    starred(1, "zeta/open", { language: "Zig" }),
    starred(2, "acme/open", { language: null }),
    starred(3, "acme/fork", { language: "C++" }),
    starred(4, "vault/plans", { ...secret, language: "Haskell" }),
    starred(5, "corp/tool", {
      private: true,
      visibility: "internal",
      language: "COBOL",
    }),
    starred(6, "ghost/tool", { visibility: undefined, language: "Ada" }),
  ];

  const owner = await alice(
    ...kept,
    starred(7, "gone/tool", { language: "Perl" })
  );

  owner.star(...kept);
  await syncAfterCooldown(owner.rpc);
  const other = await bob(starred(4, "vault/plans", secret));

  const reader = await owner.connect();
  const privateReader = await owner.connect(withPrivate);
  const stranger = await other.connect(withPrivate);
  const newcomer = await other.connect();

  assert.deepEqual(await listFilters(app, reader), {
    ownerLogin: ["acme", "zeta"],
    languages: ["C++", "Zig"],
    visibility: ["public"],
  });
  assert.deepEqual(await listFilters(app, privateReader), {
    ownerLogin: ["acme", "vault", "zeta"],
    languages: ["C++", "Haskell", "Zig"],
    visibility: ["public", "private"],
  });
  assert.deepEqual(await listFilters(app, stranger), {
    ownerLogin: ["vault"],
    languages: ["TypeScript"],
    visibility: ["private"],
  });
  assert.deepEqual(await listFilters(app, newcomer), {
    ownerLogin: [],
    languages: [],
    visibility: [],
  });

  const nothing = {
    repositories: [],
    total: 0,
    hasMore: false,
    nextCursor: null,
  };

  // A hidden owner, name or language looks exactly like one that is missing.
  const hidden: JsonObject[] = [
    { ownerLogin: "nobody" },
    ...["vault", "corp", "ghost", "gone"].map((ownerLogin) => ({ ownerLogin })),
    { search: "plans" },
    { languages: ["Haskell", "COBOL", "Ada", "Perl"] },
  ];

  await Promise.all(
    hidden.map(async (filters) => {
      const label = JSON.stringify(filters);
      assert.deepEqual(await search(app, reader, { filters }), nothing, label);
    })
  );

  const tools = await search(app, privateReader, {
    filters: { search: "tool" },
  });

  assert.deepEqual(tools, nothing);

  const counts = await Promise.all(
    [reader, privateReader, stranger, newcomer].map(async (token) => {
      const page = await search(app, token);

      return [idsOf(page), page.total];
    })
  );

  assert.deepEqual(counts, [
    [[3, 2, 1], 3],
    [[4, 3, 2, 1], 4],
    [[4], 1],
    [[], 0],
  ]);
});

void test("browsing as an agent leaves the web app and GitHub alone", async (t) => {
  const { app, alice, requests } = await startLibraryWorker(t);
  const { connect, rpc } = await alice(...catalog);
  const token = await connect(withPrivate);
  const web = { ownerLogin: "acme", languages: ["Rust"] };

  const before = await Promise.all([
    rpc.stars.list(web),
    rpc.stars.facets(),
    rpc.tags.list(),
  ]);

  const sent = requests.length;

  const agent = await search(app, token, {
    filters: { ownerLogin: "orbit" },
    sort: "stars-desc",
  });

  assert.deepEqual(idsOf(agent), [3, 4]);
  await listFilters(app, token);

  assert.deepEqual(
    await Promise.all([
      rpc.stars.list(web),
      rpc.stars.facets(),
      rpc.tags.list(),
    ]),
    before
  );
  assert.equal(requests.length, sent);
});
