import { describe, expect, it } from "vitest";

import { createStarRepository } from "#/server/stars/manual-sync-adapters.ts";
import type { StarRecord } from "#/server/stars/manual-sync-adapters.ts";
import type { StarredRepo } from "#/server/stars/manual-sync.ts";

const originalRepo = {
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
  isMirror: false,
  isSponsorable: null,
  stargazersCount: 7,
  starredAt: new Date("2026-08-20T12:00:00.000Z"),
} satisfies StarredRepo;

function createTestRepository() {
  const records = new Map<string, StarRecord>();
  let upsertCalls = 0;
  let nextId = 1;

  const repository = createStarRepository(
    {
      upsert: async (rows) => {
        upsertCalls += 1;

        for (const row of rows) {
          const key = `${row.userId}:${row.githubRepoId}`;
          const current = records.get(key);

          records.set(
            key,
            current ? { ...current, ...row, id: current.id } : row
          );
        }

        await Promise.resolve();
      },
    },
    () => {
      const id = `star-${nextId}`;
      nextId += 1;
      return id;
    }
  );

  return { records, repository, upsertCalls: () => upsertCalls };
}

describe("Star repository", () => {
  it("updates one user's repository row with current GitHub metadata", async () => {
    const { records, repository } = createTestRepository();

    await repository.upsert("user-a", [originalRepo]);
    await repository.upsert("user-a", [
      {
        ...originalRepo,
        name: "renamed-hoshino",
        fullName: "fellipeutaka/renamed-hoshino",
        description: "The refreshed description.",
        language: "Rust",
        isPrivate: true,
        stargazersCount: 12,
      },
    ]);

    expect([...records.values()]).toStrictEqual([
      {
        id: "star-1",
        userId: "user-a",
        githubRepoId: 42,
        name: "renamed-hoshino",
        fullName: "fellipeutaka/renamed-hoshino",
        ownerLogin: "fellipeutaka",
        description: "The refreshed description.",
        htmlUrl: "https://github.com/fellipeutaka/hoshino",
        language: "Rust",
        isPrivate: true,
        isFork: false,
        isTemplate: false,
        isArchived: false,
        isMirror: false,
        isSponsorable: null,
        stargazersCount: 12,
        starredAt: new Date("2026-08-20T12:00:00.000Z"),
      },
    ]);
  });

  it("keeps the same repository id isolated for different users", async () => {
    const { records, repository } = createTestRepository();

    await repository.upsert("user-a", [originalRepo]);
    await repository.upsert("user-b", [
      { ...originalRepo, description: "User B's catalog copy." },
    ]);

    expect([...records.values()]).toStrictEqual([
      expect.objectContaining({
        id: "star-1",
        userId: "user-a",
        description: "A starred repository catalog.",
      }),
      expect.objectContaining({
        id: "star-2",
        userId: "user-b",
        description: "User B's catalog copy.",
      }),
    ]);
  });

  it("does not remove a user's existing rows for an empty sync", async () => {
    const { records, repository, upsertCalls } = createTestRepository();

    await repository.upsert("user-a", [originalRepo]);
    await repository.upsert("user-a", []);

    expect([...records.values()]).toHaveLength(1);
    expect(upsertCalls()).toBe(1);
    expect(records.get("user-a:42")).toStrictEqual(
      expect.objectContaining({
        id: "star-1",
        userId: "user-a",
        githubRepoId: 42,
      })
    );
  });
});
