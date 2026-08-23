import { and, asc, DrizzleQueryError, eq } from "drizzle-orm";

import { db } from "#/db/index.ts";
import { userTag } from "#/db/schema.ts";

export type UserTagRecord = typeof userTag.$inferSelect;

export interface UserTagSummary {
  id: string;
  name: string;
}

export function toUserTagSummary(
  tag: Pick<UserTagRecord, "id" | "name">
): UserTagSummary {
  return { id: tag.id, name: tag.name };
}

export interface UserTagStore {
  list: (userId: string) => Promise<UserTagRecord[]>;
  create: (userId: string, name: string) => Promise<UserTagRecord>;
  rename: (
    userId: string,
    tagId: string,
    name: string
  ) => Promise<UserTagRecord | undefined>;
  delete: (userId: string, tagId: string) => Promise<boolean>;
}

export class UserTagNameConflictError extends Error {
  constructor() {
    super("A tag with this name already exists.");
    this.name = "UserTagNameConflictError";
  }
}

export function normalizeUserTagName(name: string): string {
  return name.trim().toLowerCase();
}

export function isUniqueConstraintViolation(error: Error): boolean {
  let currentError: Error | undefined = error;

  while (currentError) {
    if ("code" in currentError && currentError.code === "23505") {
      return true;
    }

    currentError =
      currentError instanceof DrizzleQueryError
        ? currentError.cause
        : undefined;
  }

  return false;
}

export const databaseUserTagStore: UserTagStore = {
  list: async (userId) =>
    await db.query.userTag.findMany({
      where: eq(userTag.userId, userId),
      orderBy: asc(userTag.name),
    }),

  create: async (userId, name) => {
    try {
      const [tag] = await db
        .insert(userTag)
        .values({
          id: crypto.randomUUID(),
          userId,
          name,
          normalizedName: normalizeUserTagName(name),
        })
        .returning();

      if (!tag) {
        throw new Error("The user tag could not be created.");
      }

      return tag;
    } catch (error) {
      if (error instanceof Error && isUniqueConstraintViolation(error)) {
        throw new UserTagNameConflictError();
      }

      throw error;
    }
  },

  rename: async (userId, tagId, name) => {
    try {
      const [tag] = await db
        .update(userTag)
        .set({
          name,
          normalizedName: normalizeUserTagName(name),
          updatedAt: new Date(),
        })
        .where(and(eq(userTag.id, tagId), eq(userTag.userId, userId)))
        .returning();

      return tag;
    } catch (error) {
      if (error instanceof Error && isUniqueConstraintViolation(error)) {
        throw new UserTagNameConflictError();
      }

      throw error;
    }
  },

  delete: async (userId, tagId) => {
    const deletedTags = await db
      .delete(userTag)
      .where(and(eq(userTag.id, tagId), eq(userTag.userId, userId)))
      .returning({ id: userTag.id });

    return deletedTags.length > 0;
  },
};
