import { beforeEach, describe, expect, it, vi } from "vitest";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentWriteReceipt,
  oauthClient,
  oauthConsent,
  star,
  starTag,
  user,
  userTag,
} from "#/db/schema.ts";
import type { AgentConnection } from "#/server/mcp/access.ts";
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

/** Let something happen after the request was checked, before it commits. */
async function assignAfter(meanwhile: () => Promise<void>) {
  const batch = db.batch.bind(db);

  vi.spyOn(db, "batch").mockImplementationOnce(async (statements) => {
    await meanwhile();

    return await batch(statements);
  });

  return await changeAssignments(
    "assign_tags",
    {
      assignments: [{ repository: { githubRepoId: 1 }, tags: ["Reading"] }],
      idempotencyKey: "key",
    },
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
      operationId: null,
    });
    await expect(db.select().from(agentChange)).resolves.toStrictEqual([]);
  });
});
