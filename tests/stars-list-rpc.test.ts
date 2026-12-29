import { call } from "@orpc/server";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "#/db/index.ts";
import { star, starTag, user, userTag } from "#/db/schema.ts";
import { auth } from "#/server/auth.ts";
import { createListProcedure, facets, list } from "#/server/router/stars.ts";
import type { ListStars } from "#/server/router/stars.ts";

import { resetDatabase } from "./fixtures/d1.ts";

const getSession = vi.spyOn(auth.api, "getSession");
const userId = "stars-list-rpc-user";
const otherUserId = "stars-list-rpc-other";
const now = new Date("2026-08-20T12:00:00.000Z");

const older = new Date("2020-01-01T00:00:00Z");

function createStar(githubRepoId: number, language: string | null) {
  const name = language?.toLowerCase() ?? "no-language";

  return {
    id: `${userId}-${name}`,
    userId,
    githubRepoId,
    name: `${name}-library`,
    fullName: `acme/${name}-library`,
    ownerLogin: "acme",
    description: `A library for ${language ?? "untyped"} projects.`,
    htmlUrl: `https://github.com/acme/${name}-library`,
    language,
    isPrivate: false,
    isFork: false,
    isTemplate: false,
    isArchived: false,
    isMirror: false,
    isSponsorable: false,
    stargazersCount: 1,
    starredAt: now,
    syncedAt: now,
  } satisfies typeof star.$inferInsert;
}

const personalTag = { id: "tag-personal", name: "Personal" };
const laterTag = { id: "tag-later", name: "Later" };

async function seedLibrary() {
  await db.insert(user).values(
    [userId, otherUserId].map((id) => ({
      id,
      name: id,
      email: `${id}@example.com`,
      updatedAt: now,
    }))
  );

  const typescript = {
    ...createStar(4, "TypeScript"),
    githubCreatedAt: older,
    stargazersCount: 30,
  };

  const python = {
    ...createStar(3, "Python"),
    githubCreatedAt: now,
    stargazersCount: 0,
  };

  const go = {
    ...createStar(2, "Go"),
    githubCreatedAt: older,
    ownerLogin: "other-owner",
    isArchived: true,
  };

  const laterSync = new Date(now.getTime() + 1000);

  await db.batch([
    db.insert(star).values([typescript, python, go, createStar(1, null)]),
    db.insert(star).values([
      {
        ...createStar(5, "Rust"),
        ownerLogin: "removed",
        isStarred: false,
        syncedAt: laterSync,
      },
      {
        ...createStar(4, "Swift"),
        ownerLogin: "other-user",
        userId: otherUserId,
        syncedAt: laterSync,
      },
    ]),
    db.insert(userTag).values(
      [personalTag, laterTag].map((tag) => ({
        ...tag,
        userId,
        normalizedName: tag.name.toLowerCase(),
      }))
    ),
    db.insert(starTag).values([
      { userId, starId: typescript.id, tagId: personalTag.id },
      { userId, starId: python.id, tagId: laterTag.id },
      { userId, starId: go.id, tagId: personalTag.id },
      { userId, starId: go.id, tagId: laterTag.id },
    ]),
  ]);
}

const authenticatedContext = {
  context: { headers: new Headers() },
};

describe("stars list RPC", () => {
  beforeEach(async () => {
    await resetDatabase();
    await seedLibrary();
    getSession.mockReset();
    getSession.mockResolvedValue({
      session: {
        id: `${userId}-session`,
        createdAt: now,
        updatedAt: now,
        userId,
        expiresAt: new Date("2026-08-21T12:00:00.000Z"),
        token: `${userId}-session-token`,
        ipAddress: null,
        userAgent: null,
      },
      user: {
        id: userId,
        createdAt: now,
        updatedAt: now,
        email: `${userId}@example.com`,
        emailVerified: false,
        name: "List User",
        image: null,
      },
    });
  });

  it("normalizes selections and forwards filters with the authenticated identity", async () => {
    const emptyPage = { items: [], total: 0, pageSize: 25 };
    const listStars = vi.fn<ListStars>().mockResolvedValue(emptyPage);
    const procedure = createListProcedure(listStars);

    const input = {
      search: "library",
      page: 3,
      sort: "stars-asc",
      ownerLogin: "acme",
      isPrivate: true,
      isFork: false,
      isSource: true,
      isTemplate: false,
      isArchived: true,
      isMirror: true,
      isSponsorable: false,
    } as const;

    await call(
      procedure,
      {
        ...input,
        languages: [" TypeScript ", "Python", " TypeScript"],
        tagIds: [" tag-personal ", "tag-personal", ""],
      },
      authenticatedContext
    );

    expect(listStars).toHaveBeenCalledWith({
      userId,
      ...input,
      languages: ["TypeScript", "Python"],
      tagIds: [personalTag.id],
    });
  });

  it("matches any selected language and leaves an empty selection inactive", async () => {
    const selected = await call(
      list,
      {
        search: "library",
        ownerLogin: "acme",
        languages: [" TypeScript ", "Python", "TypeScript "],
      },
      authenticatedContext
    );

    expect(selected.items.map(({ language }) => language)).toStrictEqual([
      "TypeScript",
      "Python",
    ]);

    const all = await call(list, { languages: [] }, authenticatedContext);

    expect(all.total).toBe(4);
    expect(all.items[0]).not.toHaveProperty("searchName");
    expect(all.items[0]).not.toHaveProperty("searchDescription");
    expect(all.items.map(({ language }) => language)).toContain(null);
  });

  it("returns retained tags after a repository is re-starred", async () => {
    const id = `${userId}-typescript`;
    await db.update(star).set({ isStarred: false }).where(eq(star.id, id));
    const filter = { languages: ["TypeScript"] };

    await expect(
      call(list, filter, authenticatedContext)
    ).resolves.toMatchObject({
      items: [],
      total: 0,
    });

    await db.update(star).set({ isStarred: true }).where(eq(star.id, id));

    await expect(
      call(list, filter, authenticatedContext)
    ).resolves.toMatchObject({
      items: [{ id, tags: [personalTag] }],
      total: 1,
    });
  });

  it.each([
    { sort: "starred", expected: [4, 3, 2, 1] },
    { sort: "stars-desc", expected: [4, 2, 1, 3] },
    { sort: "stars-asc", expected: [3, 1, 2, 4] },
    { sort: "created-desc", expected: [3, 4, 2, 1] },
    { sort: "created-asc", expected: [2, 4, 3, 1] },
  ] as const)(
    "orders by $sort with stable ties and unknown dates last",
    async ({ sort, expected }) => {
      const page = await call(list, { sort }, authenticatedContext);

      expect(page.items.map(({ githubRepoId }) => githubRepoId)).toStrictEqual(
        expected
      );
      expect(page.total).toBe(4);
    }
  );

  it("paginates literal Unicode matches, including legacy rows, before loading tags", async () => {
    const extra = Array.from({ length: 51 }, (_, index) => {
      const githubRepoId = 10 + index;
      const matches = index % 2 === 0;
      const description = matches ? "ÉTOILE_100%" : "ETOILEX1000";
      const legacy = index % 4 === 0;
      const repo = createStar(githubRepoId, "Go");

      return db.insert(star).values({
        ...repo,
        id: `extra-${githubRepoId}`,
        description,
        searchName: legacy ? null : repo.name,
        searchDescription: legacy ? null : description.toLowerCase(),
      });
    });

    const [firstInsert, ...rest] = extra;
    await db.batch([
      firstInsert,
      ...rest,
      db
        .insert(starTag)
        .values({ userId, tagId: laterTag.id, starId: "extra-10" }),
    ]);

    const input = {
      search: " e\u0301toile_100% ",
      languages: ["Go"],
      sort: "stars-desc" as const,
    };

    const first = await call(list, input, authenticatedContext);

    const second = await call(
      list,
      { ...input, page: 2 },
      authenticatedContext
    );

    expect(first).toMatchObject({ total: 26, pageSize: 25 });
    expect(first.items).toHaveLength(25);
    expect(second).toMatchObject({
      total: 26,
      items: [{ githubRepoId: 10, tags: [laterTag] }],
    });
    expect(
      [...first.items, ...second.items].map(({ githubRepoId }) => githubRepoId)
    ).toStrictEqual(Array.from({ length: 26 }, (_, index) => 60 - 2 * index));
    await expect(
      call(list, { ...input, page: 3 }, authenticatedContext)
    ).resolves.toStrictEqual({
      items: [],
      total: 26,
      pageSize: 25,
    });
  });

  it("includes distinct facets from the active library and claims no sync for legacy rows", async () => {
    await expect(
      call(facets, undefined, authenticatedContext)
    ).resolves.toStrictEqual({
      owners: ["acme", "other-owner"],
      languages: ["Go", "Python", "TypeScript"],
      lastSyncStatus: "never",
      lastSyncedAt: null,
      lastCompleteSyncAt: null,
    });
  });

  it("returns empty facets when all of the user's stars are inactive", async () => {
    await db
      .update(star)
      .set({ isStarred: false })
      .where(eq(star.userId, userId));

    await expect(
      call(facets, undefined, authenticatedContext)
    ).resolves.toStrictEqual({
      owners: [],
      languages: [],
      lastSyncStatus: "never",
      lastSyncedAt: null,
      lastCompleteSyncAt: null,
    });
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER])(
    "rejects invalid page %s",
    async (page) => {
      await expect(
        call(list, { page }, authenticatedContext)
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
  );

  const tagFilterCases = [
    {
      name: "one selected tag",
      input: { tagIds: [" tag-personal ", "tag-personal"] },
      expectedIds: [`${userId}-typescript`, `${userId}-go`],
    },
    {
      name: "several selected tags with OR semantics",
      input: { tagIds: ["tag-personal", "tag-later"] },
      expectedIds: [`${userId}-typescript`, `${userId}-python`, `${userId}-go`],
    },
    {
      name: "combines the tag group with the owner filter",
      input: { ownerLogin: "acme", tagIds: ["tag-personal"] },
      expectedIds: [`${userId}-typescript`],
    },
    {
      name: "combines the tag group with a repository attribute filter",
      input: { isArchived: true, tagIds: ["tag-personal"] },
      expectedIds: [`${userId}-go`],
    },
    {
      name: "only untagged repositories",
      input: { includeUntagged: true },
      expectedIds: [`${userId}-no-language`],
    },
    {
      name: "tags and untagged repositories as one OR group",
      input: { tagIds: ["tag-personal"], includeUntagged: true },
      expectedIds: [
        `${userId}-typescript`,
        `${userId}-go`,
        `${userId}-no-language`,
      ],
    },
    {
      name: "an empty tag selection",
      input: { tagIds: [], includeUntagged: false },
      expectedIds: [
        `${userId}-typescript`,
        `${userId}-python`,
        `${userId}-go`,
        `${userId}-no-language`,
      ],
    },
    {
      name: "combines the tag group with other filter groups",
      input: {
        search: "typescript",
        languages: ["TypeScript"],
        tagIds: ["tag-personal", "tag-later"],
      },
      expectedIds: [`${userId}-typescript`],
    },
  ];

  it.each(tagFilterCases)(
    "applies the $name selection to both the count and the page",
    async ({ input, expectedIds }) => {
      const page = await call(list, input, authenticatedContext);

      expect(page.items.map(({ id }) => id)).toStrictEqual(expectedIds);
      expect(page.total).toBe(expectedIds.length);
    }
  );
});
