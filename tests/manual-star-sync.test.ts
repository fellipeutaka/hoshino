import { describe, expect, it } from "vitest";

import { createManualStarSync } from "#/server/stars/manual-sync.ts";
import type { StarredRepo } from "#/server/stars/manual-sync.ts";

const syncedRepo = {
  githubRepoId: 42,
  name: "hoshino",
  fullName: "fellipeutaka/hoshino",
  ownerLogin: "fellipeutaka",
  description: "A starred repository catalog.",
  htmlUrl: "https://github.com/fellipeutaka/hoshino",
  language: "TypeScript",
  isPrivate: false,
  isFork: false,
  isTemplate: false,
  isArchived: false,
  stargazersCount: 7,
  starredAt: new Date("2026-08-20T12:00:00.000Z"),
} satisfies StarredRepo;

describe("Manual Star Sync", () => {
  it("persists a complete one-page result for the authenticated user", async () => {
    const requestedUserIds: string[] = [];
    const receivedTokens: string[] = [];
    const persisted: {
      userId: string;
      repos: readonly StarredRepo[];
    }[] = [];

    const sync = createManualStarSync({
      account: {
        getAccessToken: async (userId) => {
          requestedUserIds.push(userId);
          await Promise.resolve();
          return "server-only-token";
        },
      },
      github: {
        list: async (accessToken) => {
          receivedTokens.push(accessToken);
          await Promise.resolve();
          return [syncedRepo];
        },
      },
      stars: {
        upsert: async (userId, repos) => {
          persisted.push({ userId, repos });
          await Promise.resolve();
        },
      },
    });

    await expect(sync("user-123")).resolves.toStrictEqual({ count: 1 });

    expect(requestedUserIds).toStrictEqual(["user-123"]);
    expect(receivedTokens).toStrictEqual(["server-only-token"]);
    expect(persisted).toStrictEqual([
      {
        userId: "user-123",
        repos: [syncedRepo],
      },
    ]);
  });

  it("completes an empty result with a zero count", async () => {
    const persisted: {
      userId: string;
      repos: readonly StarredRepo[];
    }[] = [];

    const sync = createManualStarSync({
      account: {
        getAccessToken: async () => {
          await Promise.resolve();
          return "server-only-token";
        },
      },
      github: {
        list: async () => {
          await Promise.resolve();
          return [];
        },
      },
      stars: {
        upsert: async (userId, repos) => {
          persisted.push({ userId, repos });
          await Promise.resolve();
        },
      },
    });

    await expect(sync("user-123")).resolves.toStrictEqual({ count: 0 });
    expect(persisted).toStrictEqual([{ userId: "user-123", repos: [] }]);
  });
});
