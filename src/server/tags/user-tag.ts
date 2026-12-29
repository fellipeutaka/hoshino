import { and, asc, eq, inArray, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";

import { failedConstraint } from "#/db/failed-constraint.ts";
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

/** The name of a tag, wherever the user or an agent enters it. */
export const tagNameSchema = z
  .string()
  .trim()
  .min(1, "Tag names cannot be empty.")
  .max(50, "Tag names must be 50 characters or fewer.");

export function normalizeUserTagName(name: string): string {
  return name.trim().toLowerCase();
}

export function isTagNameConflict(error: Error) {
  return failedConstraint(
    error,
    "UNIQUE constraint failed: user_tag.user_id, user_tag.normalized_name"
  );
}

/** Create a tag. Can run in a D1 batch with the rest of a change. */
export function insertUserTag(userId: string, tag: UserTagSummary) {
  return db.insert(userTag).values({
    ...tag,
    userId,
    normalizedName: normalizeUserTagName(tag.name),
  });
}

/** Create any number of tags with one statement and one parameter. */
export function insertUserTags(userId: string, tags: UserTagSummary[]) {
  const rows = tags.map(({ id, name }) => ({
    id,
    name,
    normalizedName: normalizeUserTagName(name),
  }));

  const now = sql<Date>`${sql.param(new Date(), userTag.createdAt)}`;

  return db.insert(userTag).select(
    db
      .select({
        id: sql<string>`value ->> 'id'`.as("id"),
        userId: sql<string>`${userId}`.as("user_id"),
        name: sql<string>`value ->> 'name'`.as("name"),
        normalizedName: sql<string>`value ->> 'normalizedName'`.as(
          "normalized_name"
        ),
        revision: sql<number>`1`.as("revision"),
        createdAt: now.as("created_at"),
        updatedAt: now.as("updated_at"),
      })
      .from(sql`json_each(${JSON.stringify(rows)})`)
  );
}

/** Rename a tag as one more edit. Can run in a D1 batch, like the above. */
export function updateUserTagName(
  userId: string,
  { id, name }: UserTagSummary,
  condition?: SQL
) {
  return db
    .update(userTag)
    .set({
      name,
      normalizedName: normalizeUserTagName(name),
      revision: sql`${userTag.revision} + 1`,
      updatedAt: new Date(),
    })
    .where(and(eq(userTag.id, id), eq(userTag.userId, userId), condition));
}

/** Find the user's tag with this name, whatever its capitalization. */
export async function findUserTag(userId: string, name: string) {
  return await db.query.userTag.findFirst({
    where: and(
      eq(userTag.userId, userId),
      eq(userTag.normalizedName, normalizeUserTagName(name))
    ),
  });
}

export const databaseUserTagStore: UserTagStore = {
  list: async (userId) =>
    await db.query.userTag.findMany({
      where: eq(userTag.userId, userId),
      orderBy: asc(userTag.name),
    }),

  create: async (userId, name) => {
    try {
      const [tag] = await insertUserTag(userId, {
        id: crypto.randomUUID(),
        name,
      }).returning();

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
      const [tag] = await updateUserTagName(userId, {
        id: tagId,
        name,
      }).returning();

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

export function isTagId(reference: string) {
  return z.regexes.guid.test(reference);
}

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
      // A deleted ID must never select a tag that uses it as its name.
      const tag =
        byId.get(reference) ??
        (isTagId(reference)
          ? undefined
          : byName.get(normalizeUserTagName(reference)));

      return tag
        ? [
            [
              reference,
              { id: tag.id, name: tag.name, revision: tag.revision },
            ] as const,
          ]
        : [];
    })
  );
}
