import { call } from "@orpc/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { userTag } from "#/db/schema.ts";
import { auth } from "#/server/auth.ts";
import {
  createCreateProcedure,
  createDeleteProcedure,
  createListProcedure,
  createRenameProcedure,
} from "#/server/router/tags.ts";
import { UserTagNameConflictError } from "#/server/tags/user-tag.ts";
import type { UserTagStore } from "#/server/tags/user-tag.ts";

type UserTagRecord = typeof userTag.$inferSelect;

const getSession = vi.spyOn(auth.api, "getSession");
const userId = "user-tag-rpc-user";
const now = new Date("2026-08-20T12:00:00.000Z");

const authenticatedContext = {
  context: { headers: new Headers() },
};

function createTag(id: string, ownerId: string, name: string): UserTagRecord {
  return {
    id,
    userId: ownerId,
    name,
    normalizedName: name.toLowerCase(),
    revision: 1,
    createdAt: now,
    updatedAt: now,
  };
}

function createStore() {
  return {
    list: vi.fn<UserTagStore["list"]>(),
    create: vi.fn<UserTagStore["create"]>(),
    rename: vi.fn<UserTagStore["rename"]>(),
    delete: vi.fn<UserTagStore["delete"]>(),
  } satisfies UserTagStore;
}

describe("user tag RPC", () => {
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
        name: "Tag User",
        image: null,
      },
    });
  });

  it("creates a tag for the authenticated user after trimming its name", async () => {
    const store = createStore();
    store.create.mockResolvedValue(
      createTag("tag-1", userId, "Personal Project")
    );
    const create = createCreateProcedure(store);

    await expect(
      call(create, { name: "  Personal Project  " }, authenticatedContext)
    ).resolves.toStrictEqual({ id: "tag-1", name: "Personal Project" });

    expect(store.create).toHaveBeenCalledWith(userId, "Personal Project");
  });

  it("lists only the authenticated user's tags", async () => {
    const store = createStore();
    store.list.mockResolvedValue([
      createTag("tag-1", userId, "Personal Project"),
    ]);
    const list = createListProcedure(store);

    await expect(
      call(list, undefined, authenticatedContext)
    ).resolves.toStrictEqual([{ id: "tag-1", name: "Personal Project" }]);

    expect(store.list).toHaveBeenCalledWith(userId);
  });

  it("renames a tag without changing its display capitalization", async () => {
    const store = createStore();
    store.rename.mockResolvedValue(createTag("tag-1", userId, "In Progress"));
    const rename = createRenameProcedure(store);

    await expect(
      call(
        rename,
        { tagId: "tag-1", name: "  In Progress  " },
        authenticatedContext
      )
    ).resolves.toStrictEqual({ id: "tag-1", name: "In Progress" });

    expect(store.rename).toHaveBeenCalledWith(userId, "tag-1", "In Progress");
  });

  it("deletes only a tag owned by the authenticated user", async () => {
    const store = createStore();
    store.delete.mockResolvedValue(true);
    const remove = createDeleteProcedure(store);

    await expect(
      call(remove, { tagId: "tag-1" }, authenticatedContext)
    ).resolves.toStrictEqual({ id: "tag-1" });

    expect(store.delete).toHaveBeenCalledWith(userId, "tag-1");
  });

  it("rejects empty and overlong names before reaching the store", async () => {
    const store = createStore();
    const create = createCreateProcedure(store);

    await expect(
      call(create, { name: "   " }, authenticatedContext)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    await expect(
      call(create, { name: "a".repeat(51) }, authenticatedContext)
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    expect(store.create).not.toHaveBeenCalled();
  });

  it("returns a conflict for a duplicate name owned by the same user", async () => {
    const store = createStore();
    store.create.mockRejectedValue(new UserTagNameConflictError());
    const create = createCreateProcedure(store);

    await expect(
      call(create, { name: "Personal" }, authenticatedContext)
    ).rejects.toMatchObject({
      code: "CONFLICT",
      message: "A tag with this name already exists.",
    });
  });

  it("rejects unauthenticated tag management", async () => {
    getSession.mockResolvedValue(null);
    const store = createStore();
    const create = createCreateProcedure(store);

    await expect(
      call(create, { name: "Personal" }, authenticatedContext)
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    expect(store.create).not.toHaveBeenCalled();
  });
});
