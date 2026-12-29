import { createRouterClient } from "@orpc/server";
import { applyD1Migrations, reset } from "cloudflare:test";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  inject,
  it,
  vi,
} from "vitest";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { downloadLibrary } from "#/server/library-export.ts";
import router from "#/server/router/index.ts";

import { resetDatabase } from "./fixtures/d1.ts";
import { request, signIn, stubSignIn } from "./fixtures/github-auth.ts";
import { githubStarredRepo } from "./fixtures/github-stars.ts";
import { advancePastCooldown } from "./fixtures/sync-cooldown.ts";

// Misina captures fetch when the production GitHub client is imported.
const githubFetch = vi.hoisted(() => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);

  return fetch;
});

type Evidence = Partial<
  Omit<typeof githubStarredRepo.repo, "description" | "visibility">
> & {
  private: boolean;
  description?: string | null;
  visibility?: string | string[] | null;
};

const isPublic = { private: false, visibility: "public" };
const isPrivate = { private: true, visibility: "private" };
const isInternal = { private: true, visibility: "internal" };
const isUnverified = { private: false };

// Repository IDs follow the order of the evidence, starting at 1.
function serve(
  evidence: readonly Evidence[],
  { sponsorship = true }: { sponsorship?: boolean } = {}
) {
  githubFetch.mockImplementation(async (input) => {
    const upstream = new Request(input);

    if (new URL(upstream.url).pathname === "/graphql") {
      const { variables } = z
        .object({ variables: z.object({ ids: z.array(z.string()) }) })
        .parse(await upstream.json());

      return sponsorship
        ? Response.json({
            data: {
              nodes: variables.ids.map((id) => ({
                id,
                hasSponsorshipsEnabled: true,
              })),
            },
          })
        : new Response(null, { status: 503 });
    }

    return Response.json(
      evidence.map((facts, index) => {
        const id = index + 1;

        const { visibility: _, ...repo } = githubStarredRepo.repo;

        return {
          starred_at: new Date(Date.UTC(2026, 0, 1) - id).toISOString(),
          repo: {
            ...repo,
            id,
            node_id: `node-${id}`,
            name: `repo-${id}`,
            ...facts,
          },
        };
      })
    );
  });
}

async function openLibrary() {
  const cookie = await signIn();

  const { stars, tags } = createRouterClient(router, {
    context: { headers: new Headers({ cookie }) },
  });

  async function visibilities() {
    const { items } = await stars.list({});

    return items.map(({ visibility }) => visibility);
  }

  return { stars, tags, cookie, visibilities };
}

async function exportLibrary(cookie: string) {
  const response = await downloadLibrary({
    request: new Request("http://localhost:3000/api/library/export", {
      headers: { cookie },
    }),
  });

  return await response.json();
}

describe("repository visibility", () => {
  beforeEach(async () => {
    await resetDatabase();
    stubSignIn();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("keeps GitHub's public, private and internal categories apart", async () => {
    const { stars, visibilities } = await openLibrary();
    serve([isPublic, isPrivate, isInternal]);

    await expect(stars.sync()).resolves.toStrictEqual({
      count: 3,
      partial: false,
    });
    await expect(visibilities()).resolves.toStrictEqual([
      "public",
      "private",
      "internal",
    ]);
  });

  it.each([
    { name: "missing", evidence: { private: false } },
    { name: "missing on a private repository", evidence: { private: true } },
    { name: "null", evidence: { private: false, visibility: null } },
    {
      name: "unsupported",
      evidence: { private: false, visibility: "limited" },
    },
    {
      name: "differently cased",
      evidence: { private: false, visibility: "PUBLIC" },
    },
    {
      name: "an inherited name",
      evidence: { private: false, visibility: "toString" },
    },
    { name: "not text", evidence: { private: false, visibility: ["public"] } },
    {
      name: "public but flagged private",
      evidence: { private: true, visibility: "public" },
    },
    {
      name: "private but flagged public",
      evidence: { private: false, visibility: "private" },
    },
    {
      name: "internal but flagged public",
      evidence: { private: false, visibility: "internal" },
    },
  ] satisfies { name: string; evidence: Evidence }[])(
    "syncs the repository with unknown visibility when GitHub's value is $name",
    async ({ evidence }) => {
      const { stars } = await openLibrary();
      serve([evidence]);

      // The list itself is complete, so missing stars still become inactive.
      await expect(stars.sync()).resolves.toStrictEqual({
        count: 1,
        partial: false,
      });
      await expect(stars.list({})).resolves.toMatchObject({
        total: 1,
        items: [{ visibility: null, isPrivate: evidence.private }],
      });
    }
  );

  it("follows visibility changes on later syncs, including lost evidence", async () => {
    const { stars, visibilities } = await openLibrary();
    serve([isPublic, isPrivate, isPublic]);
    await stars.sync();

    serve([isPrivate, isInternal, isUnverified]);

    await expect(visibilities()).resolves.toStrictEqual([
      "public",
      "private",
      "public",
    ]);

    advancePastCooldown();
    await stars.sync();

    await expect(visibilities()).resolves.toStrictEqual([
      "private",
      "internal",
      null,
    ]);
  });

  it("keeps the last visibility of repositories a partial or failed sync could not refresh", async () => {
    const { stars, visibilities } = await openLibrary();
    serve([isPublic, isInternal]);
    await stars.sync();

    serve([isPrivate], { sponsorship: false });
    advancePastCooldown();

    await expect(stars.sync()).resolves.toMatchObject({ partial: true });
    await expect(visibilities()).resolves.toStrictEqual([
      "private",
      "internal",
    ]);

    githubFetch.mockImplementation(
      async () => await Promise.resolve(new Response(null, { status: 503 }))
    );
    advancePastCooldown();

    await expect(stars.sync()).rejects.toThrow("503");
    await expect(visibilities()).resolves.toStrictEqual([
      "private",
      "internal",
    ]);
  });

  it.each([
    { filters: {}, expected: [1, 2, 3, 4, 5] },
    { filters: { isPublic: true }, expected: [1] },
    { filters: { isPublic: false }, expected: [2, 3] },
    { filters: { isPrivate: true }, expected: [2] },
    { filters: { isPrivate: false }, expected: [1, 3] },
    { filters: { isInternal: true }, expected: [3] },
    { filters: { isInternal: false }, expected: [1, 2] },
    { filters: { isPublic: false, isInternal: false }, expected: [2] },
    { filters: { isPublic: true, isPrivate: true }, expected: [] },
  ])(
    "lists $expected for $filters without matching unknown visibility",
    async ({ filters, expected }) => {
      const { stars } = await openLibrary();
      serve([isPublic, isPrivate, isInternal, isUnverified, { private: true }]);
      await stars.sync();

      const { items, total } = await stars.list(filters);

      expect(items.map(({ githubRepoId }) => githubRepoId)).toStrictEqual(
        expected
      );
      expect(total).toBe(expected.length);
    }
  );

  it("combines visibility with search, owner, language, tags and other attributes", async () => {
    const { stars, tags } = await openLibrary();
    const other = { owner: { login: "other" } };
    serve([
      isPrivate,
      { ...isPrivate, name: "unrelated", description: null },
      { ...isPrivate, ...other },
      { ...isPrivate, language: "Go" },
      { ...isPrivate, archived: true },
      isPrivate,
      isPublic,
      isUnverified,
    ]);
    await stars.sync();
    const tag = await tags.create({ name: "Work" });
    await Promise.all(
      [1, 2, 3, 4, 5, 7, 8].map(
        async (githubRepoId) =>
          await tags.assign({ githubRepoId, tagId: tag.id })
      )
    );

    const selection = {
      search: "repo",
      ownerLogin: "fellipeutaka",
      languages: ["TypeScript", "Rust"],
      isArchived: false,
      tagIds: [tag.id],
    };

    await expect(
      stars.list({ ...selection, isPrivate: true })
    ).resolves.toMatchObject({
      total: 1,
      items: [{ githubRepoId: 1, tags: [tag] }],
    });
    await expect(
      stars.list({ ...selection, isPrivate: false })
    ).resolves.toMatchObject({ total: 1, items: [{ githubRepoId: 7 }] });
  });

  it("exports the classification of active and inactive repositories next to the original flag", async () => {
    const { stars, cookie } = await openLibrary();
    serve([isPublic, isPrivate, isInternal, isUnverified]);
    await stars.sync();
    serve([isPublic]);
    advancePastCooldown();
    await stars.sync();

    await expect(exportLibrary(cookie)).resolves.toMatchObject({
      version: 1,
      repositories: [
        { isStarred: true, visibility: "public", isPrivate: false },
        { isStarred: false, visibility: "private", isPrivate: true },
        { isStarred: false, visibility: "internal", isPrivate: true },
        { isStarred: false, visibility: null, isPrivate: false },
      ],
    });
  });

  it("migrates a legacy library intact and leaves visibility unknown until a manual sync", async () => {
    await reset();
    const migrations = inject("migrations");
    // The first three migrations predate visibility.
    await applyD1Migrations(db.$client, migrations.slice(0, 3));
    const cookie = await signIn();
    const session = await request("get-session", cookie);

    const { user } = await session.json<{ user: { id: string } }>();

    const insertStar = db.$client.prepare(
      `INSERT INTO star (id, user_id, github_repo_id, name, full_name, owner_login, html_url,
        is_private, is_fork, is_archived, stargazers_count, starred_at, is_starred)
      VALUES (?, ?, ?, 'legacy', 'demo/legacy', 'demo', 'https://github.com/demo/legacy', ?, 0, 0, 1, ?, ?)`
    );

    await db.$client.batch([
      insertStar.bind("legacy-public", user.id, 1, 0, 3000, 1),
      insertStar.bind("legacy-private", user.id, 2, 1, 2000, 1),
      insertStar.bind("legacy-inactive", user.id, 3, 0, 1000, 0),
      db.$client
        .prepare(
          "INSERT INTO user_tag (id, user_id, name, normalized_name) VALUES ('tag', ?, 'Keep', 'keep')"
        )
        .bind(user.id),
      ...["legacy-private", "legacy-inactive"].map((id) =>
        db.$client
          .prepare(
            "INSERT INTO star_tag (user_id, star_id, tag_id) VALUES (?, ?, 'tag')"
          )
          .bind(user.id, id)
      ),
    ]);

    await applyD1Migrations(db.$client, migrations);
    githubFetch.mockClear();
    const { stars } = await openLibrary();
    const tag = { id: "tag", name: "Keep" };

    await expect(stars.list({})).resolves.toMatchObject({
      total: 2,
      items: [
        { id: "legacy-public", userId: user.id, visibility: null, tags: [] },
        { id: "legacy-private", visibility: null, tags: [tag] },
      ],
    });
    await expect(stars.list({ isPublic: true })).resolves.toMatchObject({
      total: 0,
    });
    await expect(exportLibrary(cookie)).resolves.toMatchObject({
      repositories: [
        { githubRepoId: 1, visibility: null, isPrivate: false },
        { githubRepoId: 2, visibility: null, isPrivate: true },
        { githubRepoId: 3, visibility: null, isStarred: false },
      ],
      assignments: [
        { githubRepoId: 2, tagId: "tag" },
        { githubRepoId: 3, tagId: "tag" },
      ],
    });
    expect(githubFetch).not.toHaveBeenCalled();

    serve([isPublic, isPrivate]);
    await stars.sync();

    await expect(stars.list({})).resolves.toMatchObject({
      items: [
        { id: "legacy-public", visibility: "public" },
        { id: "legacy-private", visibility: "private", tags: [tag] },
      ],
    });
  });
});
