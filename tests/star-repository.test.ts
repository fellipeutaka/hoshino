import { describe, expect, it } from "vitest";

import {
  createGithubStarredRepoSource,
  createStarRepository,
} from "#/server/stars/manual-sync-adapters.ts";
import type { StarRecord } from "#/server/stars/manual-sync-adapters.ts";
import { createManualStarSync } from "#/server/stars/manual-sync.ts";
import type { StarredRepo } from "#/server/stars/manual-sync.ts";

import { sixPageGithub } from "./fixtures/github-stars.ts";

const originalRepo = {
  githubRepoId: 42,
  name: "hoshino",
  fullName: "fellipeutaka/hoshino",
  ownerLogin: "fellipeutaka",
  description: "A starred repository catalog.",
  htmlUrl: "https://github.com/fellipeutaka/hoshino",
  language: "TypeScript",
  isPrivate: false,
  visibility: "public",
  isFork: false,
  isTemplate: false,
  isArchived: false,
  isMirror: false,
  isSponsorable: null,
  stargazersCount: 7,
  githubCreatedAt: new Date("2025-06-18T04:45:00Z"),
  starredAt: new Date("2026-08-20T12:00:00.000Z"),
} satisfies StarredRepo;

const secondRepo = {
  ...originalRepo,
  githubRepoId: 43,
  name: "another-repo",
  fullName: "fellipeutaka/another-repo",
  htmlUrl: "https://github.com/fellipeutaka/another-repo",
} satisfies StarredRepo;

function createTestRepository() {
  const assignments = new Map<string, string[]>();
  const records = new Map<string, StarRecord>();
  let upsertCalls = 0;
  let markMissingCalls = 0;
  let nextId = 1;

  const repository = createStarRepository(
    {
      reconcile: async (userId, rows, complete) => {
        if (rows.length > 0) {
          upsertCalls += 1;

          for (const row of rows) {
            const key = `${row.userId}:${row.githubRepoId}`;
            const current = records.get(key);

            records.set(
              key,
              current ? { ...current, ...row, id: current.id } : row
            );
          }
        }

        if (complete) {
          markMissingCalls += 1;

          const returnedIds = new Set(
            rows.map(({ githubRepoId }) => githubRepoId)
          );

          for (const [key, record] of records) {
            if (
              record.userId === userId &&
              !returnedIds.has(record.githubRepoId)
            ) {
              records.set(key, { ...record, isStarred: false });
            }
          }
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

  return {
    assignments,
    records,
    repository,
    markMissingCalls: () => markMissingCalls,
    upsertCalls: () => upsertCalls,
  };
}

describe("Star repository", () => {
  it("stops on page six at a GitHub limit without writing to the tagged snapshot", async () => {
    const { assignments, records, repository, upsertCalls, markMissingCalls } =
      createTestRepository();

    await repository.reconcile("user-a", [originalRepo], true);
    assignments.set("star-1", ["tag-personal"]);
    const requests: string[] = [];

    const sync = createManualStarSync({
      account: {
        getAccessToken: async () => await Promise.resolve("server-only-token"),
      },
      github: createGithubStarredRepoSource(
        sixPageGithub(requests, {
          status: 429,
          statusText: "Too Many Requests",
          headers: {
            Link: '<https://api.github.com/user/starred?page=7>; rel="next"',
          },
          data: null,
        })
      ),
      stars: repository,
    });

    await expect(sync("user-a")).rejects.toMatchObject({
      name: "GithubRateLimitError",
    });
    expect(requests).toHaveLength(6);
    expect({
      upserts: upsertCalls(),
      removals: markMissingCalls(),
    }).toStrictEqual({ upserts: 1, removals: 1 });
    expect([...records.values()]).toStrictEqual([
      { ...originalRepo, userId: "user-a", id: "star-1", isStarred: true },
    ]);
    expect(assignments.get("star-1")).toStrictEqual(["tag-personal"]);
  });

  it("updates one user's repository row with current GitHub metadata", async () => {
    const { records, repository } = createTestRepository();

    await repository.reconcile("user-a", [originalRepo], false);
    await repository.reconcile(
      "user-a",
      [
        {
          ...originalRepo,
          name: "renamed-hoshino",
          fullName: "fellipeutaka/renamed-hoshino",
          description: "The refreshed description.",
          language: "Rust",
          isPrivate: true,
          visibility: "private",
          stargazersCount: 12,
        },
      ],
      false
    );

    expect([...records.values()]).toStrictEqual([
      {
        id: "star-1",
        userId: "user-a",
        isStarred: true,
        githubRepoId: 42,
        name: "renamed-hoshino",
        fullName: "fellipeutaka/renamed-hoshino",
        ownerLogin: "fellipeutaka",
        description: "The refreshed description.",
        htmlUrl: "https://github.com/fellipeutaka/hoshino",
        language: "Rust",
        isPrivate: true,
        visibility: "private",
        isFork: false,
        isTemplate: false,
        isArchived: false,
        isMirror: false,
        isSponsorable: null,
        stargazersCount: 12,
        githubCreatedAt: new Date("2025-06-18T04:45:00Z"),
        starredAt: new Date("2026-08-20T12:00:00.000Z"),
      },
    ]);
  });

  it("keeps the same repository id isolated for different users", async () => {
    const { records, repository } = createTestRepository();

    await repository.reconcile("user-a", [originalRepo], false);
    await repository.reconcile(
      "user-b",
      [{ ...originalRepo, description: "User B's catalog copy." }],
      false
    );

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

  it("preserves active rows for an empty partial sync", async () => {
    const { markMissingCalls, records, repository, upsertCalls } =
      createTestRepository();

    await repository.reconcile("user-a", [originalRepo], false);
    await repository.reconcile("user-a", [], false);

    expect([...records.values()]).toHaveLength(1);
    expect(upsertCalls()).toBe(1);
    expect(markMissingCalls()).toBe(0);
    expect(records.get("user-a:42")).toStrictEqual(
      expect.objectContaining({
        id: "star-1",
        userId: "user-a",
        githubRepoId: 42,
        isStarred: true,
      })
    );
  });

  it("marks missing repositories inactive after a complete snapshot", async () => {
    const { markMissingCalls, records, repository } = createTestRepository();

    await repository.reconcile("user-a", [originalRepo, secondRepo], false);
    await repository.reconcile("user-a", [originalRepo], true);

    expect(markMissingCalls()).toBe(1);
    expect(records).toHaveLength(2);
    expect(records.get("user-a:42")).toStrictEqual(
      expect.objectContaining({ isStarred: true })
    );
    expect(records.get("user-a:43")).toStrictEqual(
      expect.objectContaining({ isStarred: false })
    );
  });

  it("reactivates the same repository identity after it is re-starred", async () => {
    const { assignments, records, repository } = createTestRepository();

    await repository.reconcile("user-a", [originalRepo], false);
    assignments.set("star-1", ["tag-personal"]);
    await repository.reconcile("user-a", [], true);

    expect(assignments.get("star-1")).toStrictEqual(["tag-personal"]);

    await repository.reconcile(
      "user-a",
      [
        {
          ...originalRepo,
          name: "renamed-hoshino",
          fullName: "new-owner/renamed-hoshino",
          ownerLogin: "new-owner",
          htmlUrl: "https://github.com/new-owner/renamed-hoshino",
        },
      ],
      true
    );

    expect(records).toHaveLength(1);
    expect(records.get("user-a:42")).toStrictEqual(
      expect.objectContaining({
        id: "star-1",
        githubRepoId: 42,
        isStarred: true,
        name: "renamed-hoshino",
        ownerLogin: "new-owner",
      })
    );
    expect(assignments.get("star-1")).toStrictEqual(["tag-personal"]);
  });
});
