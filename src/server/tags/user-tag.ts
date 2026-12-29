import { and, asc, DrizzleQueryError, eq, inArray, or } from "drizzle-orm";

import { db } from "#/db/index.ts";
import { userTag } from "#/db/schema.ts";
import { valueList } from "#/db/value-list.ts";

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

function isTagNameConflict(error: Error) {
  return (
    error instanceof DrizzleQueryError &&
    error.cause?.message.includes(
      "UNIQUE constraint failed: user_tag.user_id, user_tag.normalized_name"
    )
  );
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
      if (error instanceof Error && isTagNameConflict(error)) {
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
      if (error instanceof Error && isTagNameConflict(error)) {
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

/**
 * Look up tags in the user's catalog by ID or by name, whatever its
 * capitalization. References that match nothing are missing from the result.
 */
export async function resolveUserTags(
  userId: string,
  references: readonly string[]
) {
  const tags = await db
    .select()
    .from(userTag)
    .where(
      and(
        eq(userTag.userId, userId),
        or(
          inArray(userTag.id, valueList(references)),
          inArray(
            userTag.normalizedName,
            valueList(references.map(normalizeUserTagName))
          )
        )
      )
    );

  const byId = new Map(tags.map((tag) => [tag.id, tag]));
  const byName = new Map(tags.map((tag) => [tag.normalizedName, tag]));

  return new Map(
    references.flatMap((reference) => {
      // An ID always means that tag, even if another one uses it as its name.
      const tag =
        byId.get(reference) ?? byName.get(normalizeUserTagName(reference));

      return tag ? [[reference, toUserTagSummary(tag)] as const] : [];
    })
  );
}
