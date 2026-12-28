import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { auth } from "#/server/auth.ts";
import { createListProcedure } from "#/server/router/stars.ts";
import type { StarListItem } from "#/server/router/stars.ts";

interface ListStarsInput {
  userId: string;
  search?: string;
  ownerLogin?: string;
  languages?: string[];
  tagIds?: string[];
  includeUntagged?: boolean;
  isPrivate?: boolean;
  isFork?: boolean;
  isSource?: boolean;
  isTemplate?: boolean;
  isArchived?: boolean;
  isMirror?: boolean;
  isSponsorable?: boolean;
}

const getSession = vi.spyOn(auth.api, "getSession");
const userId = "stars-list-rpc-user";
const otherUserId = "stars-list-rpc-other";
const now = new Date("2026-08-20T12:00:00.000Z");

function createStar(
  id: string,
  repositoryUserId: string,
  language: string | null
): StarListItem {
  return {
    id,
    userId: repositoryUserId,
    githubRepoId: Number(id.replaceAll(/\D/gu, "")) || 1,
    name: `${id}-library`,
    fullName: `acme/${id}-library`,
    ownerLogin: "acme",
    description: `A library for ${language ?? "untyped"} projects.`,
    htmlUrl: `https://github.com/acme/${id}-library`,
    language,
    isPrivate: false,
    isFork: false,
    isTemplate: false,
    isArchived: false,
    isMirror: false,
    isSponsorable: false,
    stargazersCount: 1,
    starredAt: now,
    isStarred: true,
    syncedAt: now,
    tags: [],
  };
}

const repositories: StarListItem[] = [
  createStar(`${userId}-typescript`, userId, "TypeScript"),
  createStar(`${userId}-python`, userId, "Python"),
  createStar(`${userId}-go`, userId, "Go"),
  createStar(`${userId}-no-language`, userId, null),
  createStar(`${otherUserId}-typescript`, otherUserId, "TypeScript"),
];

const personalTag = { id: "tag-personal", name: "Personal" };
const laterTag = { id: "tag-later", name: "Later" };

const taggedRepositories: StarListItem[] = [
  { ...repositories[0], tags: [personalTag] },
  { ...repositories[1], tags: [laterTag] },
  {
    ...repositories[2],
    isArchived: true,
    ownerLogin: "other-owner",
    tags: [personalTag, laterTag],
  },
  { ...repositories[3], tags: [] },
];

const authenticatedContext = {
  context: { headers: new Headers() },
};

describe("stars list RPC", () => {
  beforeEach(() => {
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

  it("returns the authenticated user's repositories matching any selected language", async () => {
    const listStars = vi.fn<(input: ListStarsInput) => Promise<StarListItem[]>>(
      async ({ userId: requestedUserId, search, ownerLogin, languages }) => {
        await Promise.resolve();

        return repositories.filter(
          (repository) =>
            repository.userId === requestedUserId &&
            (!search ||
              repository.name.includes(search) ||
              repository.description?.includes(search)) &&
            (!ownerLogin || repository.ownerLogin === ownerLogin) &&
            (!languages?.length ||
              (repository.language !== null &&
                languages.includes(repository.language)))
        );
      }
    );

    const procedure = createListProcedure(listStars);

    const result = await call(
      procedure,
      {
        search: "library",
        ownerLogin: "acme",
        languages: [" TypeScript ", "Python", "TypeScript "],
      },
      authenticatedContext
    );

    expect(result.map(({ id }) => id)).toStrictEqual([
      `${userId}-typescript`,
      `${userId}-python`,
    ]);
    expect(listStars).toHaveBeenCalledWith({
      userId,
      search: "library",
      ownerLogin: "acme",
      languages: ["TypeScript", "Python"],
    });
  });

  it("leaves the language constraint inactive for an empty selection", async () => {
    const listStars = vi.fn<(input: ListStarsInput) => Promise<StarListItem[]>>(
      async ({ userId: requestedUserId, languages }) => {
        await Promise.resolve();

        return repositories.filter(
          (repository) =>
            repository.userId === requestedUserId &&
            (!languages?.length ||
              (repository.language !== null &&
                languages.includes(repository.language)))
        );
      }
    );

    const procedure = createListProcedure(listStars);

    const result = await call(
      procedure,
      { languages: [] },
      authenticatedContext
    );

    expect(result.map(({ id }) => id)).toContain(`${userId}-no-language`);
    expect(listStars).toHaveBeenCalledWith({ userId, languages: [] });
  });

  it("passes repository attribute filters to the list operation", async () => {
    const listStars = vi.fn<(input: ListStarsInput) => Promise<StarListItem[]>>(
      async () => await Promise.resolve([])
    );

    const procedure = createListProcedure(listStars);

    await expect(
      call(
        procedure,
        {
          isPrivate: true,
          isFork: false,
          isSource: true,
          isTemplate: false,
          isArchived: true,
          isMirror: true,
          isSponsorable: false,
        },
        authenticatedContext
      )
    ).resolves.toStrictEqual([]);

    expect(listStars).toHaveBeenCalledWith({
      userId,
      isPrivate: true,
      isFork: false,
      isSource: true,
      isTemplate: false,
      isArchived: true,
      isMirror: true,
      isSponsorable: false,
    });
  });

  it("returns retained tags after a repository is re-starred", async () => {
    const restarredRepository = {
      ...repositories[0],
      tags: [{ id: "tag-1", name: "Personal" }],
    } satisfies StarListItem;

    const listStars = vi.fn<(input: ListStarsInput) => Promise<StarListItem[]>>(
      async () => await Promise.resolve([restarredRepository])
    );

    const procedure = createListProcedure(listStars);

    await expect(
      call(procedure, {}, authenticatedContext)
    ).resolves.toStrictEqual([restarredRepository]);
  });

  it("returns only active repositories from the authenticated library", async () => {
    const inactiveRepository = {
      ...repositories[0],
      id: `${userId}-inactive`,
      isStarred: false,
      tags: [personalTag],
    } satisfies StarListItem;

    const activeRepository = {
      ...repositories[1],
      isStarred: true,
      tags: [laterTag],
    } satisfies StarListItem;

    const listStars = vi.fn<(input: ListStarsInput) => Promise<StarListItem[]>>(
      async ({ userId: requestedUserId }) =>
        await Promise.resolve(
          [inactiveRepository, activeRepository].filter(
            (repository) =>
              repository.userId === requestedUserId && repository.isStarred
          )
        )
    );

    const procedure = createListProcedure(listStars);

    await expect(
      call(procedure, {}, authenticatedContext)
    ).resolves.toStrictEqual([activeRepository]);
  });

  const tagFilterCases = [
    {
      name: "one selected tag",
      input: { tagIds: [" tag-personal ", "tag-personal"] },
      expectedInput: { tagIds: ["tag-personal"] },
      expectedIds: [`${userId}-typescript`, `${userId}-go`],
    },
    {
      name: "several selected tags with OR semantics",
      input: { tagIds: ["tag-personal", "tag-later"] },
      expectedInput: { tagIds: ["tag-personal", "tag-later"] },
      expectedIds: [`${userId}-typescript`, `${userId}-python`, `${userId}-go`],
    },
    {
      name: "combines the tag group with the owner filter",
      input: { ownerLogin: "acme", tagIds: ["tag-personal"] },
      expectedInput: { ownerLogin: "acme", tagIds: ["tag-personal"] },
      expectedIds: [`${userId}-typescript`],
    },
    {
      name: "combines the tag group with a repository attribute filter",
      input: { isArchived: true, tagIds: ["tag-personal"] },
      expectedInput: { isArchived: true, tagIds: ["tag-personal"] },
      expectedIds: [`${userId}-go`],
    },
    {
      name: "only untagged repositories",
      input: { includeUntagged: true },
      expectedInput: { includeUntagged: true },
      expectedIds: [`${userId}-no-language`],
    },
    {
      name: "tags and untagged repositories as one OR group",
      input: { tagIds: ["tag-personal"], includeUntagged: true },
      expectedInput: { tagIds: ["tag-personal"], includeUntagged: true },
      expectedIds: [
        `${userId}-typescript`,
        `${userId}-go`,
        `${userId}-no-language`,
      ],
    },
    {
      name: "an empty tag selection",
      input: { tagIds: [], includeUntagged: false },
      expectedInput: { tagIds: [], includeUntagged: false },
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
      expectedInput: {
        search: "typescript",
        languages: ["TypeScript"],
        tagIds: ["tag-personal", "tag-later"],
      },
      expectedIds: [`${userId}-typescript`],
    },
  ] satisfies {
    name: string;
    input: Omit<ListStarsInput, "userId">;
    expectedInput: Omit<ListStarsInput, "userId">;
    expectedIds: string[];
  }[];

  it.each(tagFilterCases)(
    "applies the $name selection at the authenticated list seam",
    async ({ input, expectedInput, expectedIds }) => {
      const listStars = vi.fn<
        (input: ListStarsInput) => Promise<StarListItem[]>
      >(
        async ({
          userId: requestedUserId,
          search,
          ownerLogin,
          languages,
          tagIds,
          includeUntagged,
          isArchived,
        }) => {
          await Promise.resolve();

          return taggedRepositories.filter((repository) => {
            const matchesTagGroup =
              (!tagIds?.length && !includeUntagged) ||
              Boolean(
                tagIds?.some((tagId) =>
                  repository.tags.some((tag) => tag.id === tagId)
                )
              ) ||
              Boolean(includeUntagged && repository.tags.length === 0);

            return (
              repository.userId === requestedUserId &&
              (!search ||
                repository.name.includes(search) ||
                repository.description?.includes(search)) &&
              (!ownerLogin || repository.ownerLogin === ownerLogin) &&
              (!languages?.length ||
                (repository.language !== null &&
                  languages.includes(repository.language))) &&
              (isArchived === undefined ||
                repository.isArchived === isArchived) &&
              matchesTagGroup
            );
          });
        }
      );

      const procedure = createListProcedure(listStars);

      const result = await call(procedure, input, authenticatedContext);

      expect(result.map(({ id }) => id)).toStrictEqual(expectedIds);
      expect(listStars).toHaveBeenCalledWith({
        userId,
        ...expectedInput,
      });
    }
  );
});
