import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { userTag } from "#/db/schema.ts";
import { auth } from "#/server/auth.ts";
import {
  createAssignProcedure,
  createUnassignProcedure,
} from "#/server/router/tags.ts";
import type { StarTagAssignmentStore } from "#/server/tags/star-tag.ts";

type UserTagRecord = typeof userTag.$inferSelect;

const getSession = vi.spyOn(auth.api, "getSession");
const userId = "tag-assignment-user";
const now = new Date("2026-08-20T12:00:00.000Z");

const authenticatedContext = {
  context: { headers: new Headers() },
};

function createTag(id: string, name: string): UserTagRecord {
  return {
    id,
    userId,
    name,
    normalizedName: name.toLowerCase(),
    revision: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function createStore() {
  return {
    assign: vi.fn<StarTagAssignmentStore["assign"]>(),
    remove: vi.fn<StarTagAssignmentStore["remove"]>(),
  } satisfies StarTagAssignmentStore;
}

describe("tag assignment RPC", () => {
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
        name: "Tag Assignment User",
        image: null,
      },
    });
  });

  it("assigns several owned tags using the stable repository identity", async () => {
    const store = createStore();
    store.assign
      .mockResolvedValueOnce(createTag("tag-personal", "Personal"))
      .mockResolvedValueOnce(createTag("tag-later", "Want to try"));
    const assign = createAssignProcedure(store);

    await expect(
      call(
        assign,
        { githubRepoId: 42, tagId: "tag-personal" },
        authenticatedContext
      )
    ).resolves.toStrictEqual({
      githubRepoId: 42,
      tag: { id: "tag-personal", name: "Personal" },
    });
    await expect(
      call(
        assign,
        { githubRepoId: 42, tagId: "tag-later" },
        authenticatedContext
      )
    ).resolves.toStrictEqual({
      githubRepoId: 42,
      tag: { id: "tag-later", name: "Want to try" },
    });

    expect(store.assign).toHaveBeenNthCalledWith(1, userId, 42, "tag-personal");
    expect(store.assign).toHaveBeenNthCalledWith(2, userId, 42, "tag-later");
  });

  it("removes only the authenticated user's assignment", async () => {
    const store = createStore();
    store.remove.mockResolvedValue(true);
    const unassign = createUnassignProcedure(store);

    await expect(
      call(
        unassign,
        { githubRepoId: 42, tagId: "tag-personal" },
        authenticatedContext
      )
    ).resolves.toStrictEqual({ githubRepoId: 42, tagId: "tag-personal" });

    expect(store.remove).toHaveBeenCalledWith(userId, 42, "tag-personal");
  });

  it("passes one tag identity through assignments for several repositories", async () => {
    const store = createStore();
    store.assign.mockResolvedValue(createTag("tag-personal", "Personal"));
    const assign = createAssignProcedure(store);

    await call(
      assign,
      { githubRepoId: 42, tagId: "tag-personal" },
      authenticatedContext
    );
    await call(
      assign,
      { githubRepoId: 84, tagId: "tag-personal" },
      authenticatedContext
    );

    expect(store.assign).toHaveBeenNthCalledWith(1, userId, 42, "tag-personal");
    expect(store.assign).toHaveBeenNthCalledWith(2, userId, 84, "tag-personal");
  });

  it("does not reveal assignments that are not owned by the caller", async () => {
    const store = createStore();
    const assign = createAssignProcedure(store);

    await expect(
      call(
        assign,
        { githubRepoId: 42, tagId: "other-user-tag" },
        authenticatedContext
      )
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("rejects unauthenticated assignment requests", async () => {
    getSession.mockResolvedValue(null);
    const store = createStore();
    const assign = createAssignProcedure(store);

    await expect(
      call(
        assign,
        { githubRepoId: 42, tagId: "tag-personal" },
        authenticatedContext
      )
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    expect(store.assign).not.toHaveBeenCalled();
  });
});
