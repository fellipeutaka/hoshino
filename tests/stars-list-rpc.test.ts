import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { auth } from "#/lib/auth.ts";
import { createListProcedure } from "#/server/router/stars.ts";
import type { StarListItem } from "#/server/router/stars.ts";

interface ListStarsInput {
  userId: string;
  search?: string;
  ownerLogin?: string;
  languages?: string[];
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

  it("returns assigned tags with each repository", async () => {
    const taggedRepository = {
      ...repositories[0],
      tags: [{ id: "tag-1", name: "Personal" }],
    } satisfies StarListItem;
    const listStars = vi.fn<(input: ListStarsInput) => Promise<StarListItem[]>>(
      async () => await Promise.resolve([taggedRepository])
    );
    const procedure = createListProcedure(listStars);

    await expect(
      call(procedure, {}, authenticatedContext)
    ).resolves.toStrictEqual([taggedRepository]);
  });
});
