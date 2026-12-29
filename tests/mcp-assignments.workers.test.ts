import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentContinuation,
  agentWriteReceipt,
  oauthClient,
  oauthConsent,
  star,
  starTag,
  user,
  userTag,
} from "#/db/schema.ts";
import type { AgentConnection } from "#/server/mcp/access.ts";
import type { AssignmentsInput } from "#/server/mcp/assignment-plan.ts";
import { changeAssignments } from "#/server/mcp/assignments.ts";

import { resetDatabase } from "./fixtures/d1.ts";

const now = new Date("2026-12-29T12:00:00Z");

const connection: AgentConnection = {
  connectionId: "connection",
  userId: "owner",
  clientName: "Test agent",
  permissions: ["stars:read", "stars:read:private", "tags:read", "tags:write"],
  lastUsedAt: null,
};

async function connectOwner() {
  await resetDatabase();
  await db
    .insert(user)
    .values({ id: "owner", name: "O", email: "o@example.com" });
  await db.insert(oauthClient).values({
    id: "client",
    clientId: "client",
    redirectUris: "[]",
  });
  await db.insert(oauthConsent).values({
    id: "connection",
    clientId: "client",
    userId: "owner",
    scopes: JSON.stringify(connection.permissions),
    createdAt: now,
    updatedAt: now,
  });
  await db.insert(userTag).values({
    id: "tag",
    userId: "owner",
    name: "Reading",
    normalizedName: "reading",
  });
  await db.insert(star).values({
    id: "star",
    userId: "owner",
    githubRepoId: 1,
    name: "plans",
    fullName: "vault/plans",
    ownerLogin: "vault",
    htmlUrl: "https://github.com/vault/plans",
    isPrivate: true,
    visibility: "private",
    isFork: false,
    isArchived: false,
    stargazersCount: 0,
    starredAt: now,
  });
}

const assignReading = {
  assignments: [{ repository: { githubRepoId: 1 }, tags: ["Reading"] }],
};

/** Let something happen after the request was checked, before it commits. */
async function assignAfter(
  meanwhile: () => Promise<void>,
  selection: Partial<AssignmentsInput> = assignReading
) {
  const batch = db.batch.bind(db);

  vi.spyOn(db, "batch").mockImplementationOnce(async (statements) => {
    await meanwhile();

    return await batch(statements);
  });

  return await changeAssignments(
    "assign_tags",
    { ...selection, idempotencyKey: "key" },
    connection
  );
}

async function scopes(...granted: string[]) {
  await db.update(oauthConsent).set({ scopes: JSON.stringify(granted) });
}

describe("a change that lost its access before it committed", () => {
  beforeEach(connectOwner);

  it.each<[string, () => Promise<void>, string]>([
    [
      "the repository was unstarred",
      async () => {
        await db.update(star).set({ isStarred: false });
      },
      "not_found",
    ],
    [
      "the repository became internal",
      async () => {
        await db.update(star).set({ visibility: "internal" });
      },
      "not_found",
    ],
    [
      "private access was withdrawn",
      async () => {
        await scopes("stars:read", "tags:read", "tags:write");
      },
      "not_found",
    ],
    [
      "the tag was deleted",
      async () => {
        await db.delete(userTag);
      },
      "tag_not_found",
    ],
    [
      "managing tags was withdrawn",
      async () => {
        await scopes("stars:read", "stars:read:private", "tags:read");
      },
      "permission_required",
    ],
    [
      "the connection was revoked",
      async () => {
        await db.delete(oauthConsent);
      },
      "permission_required",
    ],
  ])("changes nothing when %s", async (_, meanwhile, code) => {
    await expect(assignAfter(meanwhile)).rejects.toThrow(
      expect.objectContaining({ name: "ToolError", code })
    );
    await expect(db.select().from(starTag)).resolves.toStrictEqual([]);
    await expect(db.select().from(agentChange)).resolves.toStrictEqual([]);
    await expect(db.select().from(agentWriteReceipt)).resolves.toStrictEqual(
      []
    );
  });

  it("reports what is true when it commits, not when it was checked", async () => {
    const result = await assignAfter(async () => {
      await db
        .insert(starTag)
        .values({ userId: "owner", starId: "star", tagId: "tag" });
    });

    expect(result).toStrictEqual({
      matched: 1,
      changed: 0,
      unchanged: 1,
      createdTags: [],
      operationId: null,
    });
    await expect(db.select().from(agentChange)).resolves.toStrictEqual([]);
  });
});

const creating = (...tags: string[]) => ({
  repositories: [{ githubRepoId: 1 }],
  tags,
  createMissingTags: true,
});

const tagsInCatalog = async () =>
  await db.select({ id: userTag.id, name: userTag.name }).from(userTag);

describe("a batch planned on a library that changed before it committed", () => {
  beforeEach(connectOwner);

  it("reuses a tag that someone else created meanwhile", async () => {
    const result = await assignAfter(async () => {
      await db.insert(userTag).values({
        id: "theirs",
        userId: "owner",
        name: "Frontend",
        normalizedName: "frontend",
      });
    }, creating("FRONTEND"));

    expect(result).toMatchObject({ changed: 1, createdTags: [] });
    await expect(
      db.select({ tagId: starTag.tagId }).from(starTag)
    ).resolves.toStrictEqual([{ tagId: "theirs" }]);
  });

  it("creates a requested tag that was deleted meanwhile", async () => {
    const result = await assignAfter(async () => {
      await db.delete(userTag);
    }, creating("Reading"));

    expect(result).toMatchObject({
      changed: 1,
      createdTags: [{ name: "Reading" }],
    });
    await expect(tagsInCatalog()).resolves.toStrictEqual(result.createdTags);
  });

  it("leaves no new tag behind when a repository is gone", async () => {
    await expect(
      assignAfter(
        async () => {
          await db.update(star).set({ isStarred: false });
        },
        creating("Reading", "Fresh")
      )
    ).rejects.toThrow(expect.objectContaining({ code: "not_found" }));

    await expect(tagsInCatalog()).resolves.toStrictEqual([
      { id: "tag", name: "Reading" },
    ]);
    await expect(db.select().from(agentChange)).resolves.toStrictEqual([]);
  });

  it("rejects a filter batch if a selected repository was hidden", async () => {
    await expect(
      assignAfter(
        async () => {
          await db.update(star).set({ visibility: "internal" });
        },
        { filters: { untagged: true }, tags: ["Reading"] }
      )
    ).rejects.toThrow(expect.objectContaining({ code: "not_found" }));
    await expect(db.select().from(starTag)).resolves.toStrictEqual([]);
  });
});

const batchState = async () => ({
  links: await db.$count(starTag),
  changes: await db.$count(agentChange),
  receipts: await db.$count(agentWriteReceipt),
  progress: await db
    .select({ position: agentContinuation.position })
    .from(agentContinuation),
});

describe("a continued batch that lost its access before it committed", () => {
  const everything: Partial<AssignmentsInput> = {
    filters: { isFork: false },
    tags: ["Reading"],
  };

  beforeEach(async () => {
    await connectOwner();
    const [original] = await db.select().from(star);

    const copies = Array.from({ length: 500 }, (_, index) => ({
      ...original,
      id: `copy-${index}`,
      githubRepoId: index + 2,
    }));

    // D1 takes 100 values per statement.
    const [first, ...rest] = copies.map((copy) => db.insert(star).values(copy));
    await db.batch([first, ...rest]);
  });

  it.each<[string, () => Promise<void>, string]>([
    [
      "a repository was unstarred",
      async () => {
        await db.update(star).set({ isStarred: false });
      },
      "unavailable_repositories",
    ],
    [
      "private access was withdrawn",
      async () => {
        await scopes("stars:read", "tags:read", "tags:write");
      },
      "unavailable_repositories",
    ],
    [
      "the tag was deleted",
      async () => {
        await db.delete(userTag);
      },
      "tag_not_found",
    ],
    [
      "managing tags was withdrawn",
      async () => {
        await scopes("stars:read", "stars:read:private", "tags:read");
      },
      "permission_required",
    ],
    [
      "the selection expired",
      async () => {
        await db.update(agentContinuation).set({ createdAt: new Date(0) });
      },
      "invalid_continuation",
    ],
  ])("stays where it was when %s", async (_, meanwhile, code) => {
    const first = await changeAssignments(
      "assign_tags",
      { ...everything, idempotencyKey: "first" },
      connection
    );

    const continuation = first.progress?.continuation ?? undefined;
    const { links: _links, ...before } = await batchState();

    await expect(assignAfter(meanwhile, { continuation })).rejects.toThrow(
      expect.objectContaining({ name: "ToolError", code })
    );
    await expect(batchState()).resolves.toMatchObject({
      ...before,
      progress: [{ position: 500 }],
    });
  });

  it("saves nothing when the connection was revoked during the first batch", async () => {
    await expect(
      assignAfter(async () => {
        await db.delete(oauthConsent);
      }, everything)
    ).rejects.toThrow(expect.objectContaining({ code: "permission_required" }));
    await expect(batchState()).resolves.toStrictEqual({
      links: 0,
      changes: 0,
      receipts: 0,
      progress: [],
    });
  });
});
