import { and, eq } from "drizzle-orm";

import { db } from "#/db/index.ts";
import { star, starTag, userTag } from "#/db/schema.ts";

import type { UserTagRecord } from "./user-tag.ts";

export interface StarTagAssignmentStore {
  assign: (
    userId: string,
    githubRepoId: number,
    tagId: string
  ) => Promise<UserTagRecord | undefined>;
  remove: (
    userId: string,
    githubRepoId: number,
    tagId: string
  ) => Promise<boolean>;
}

async function findOwnedStarId(
  userId: string,
  githubRepoId: number
): Promise<string | undefined> {
  const [ownedStar] = await db
    .select({ id: star.id })
    .from(star)
    .where(and(eq(star.userId, userId), eq(star.githubRepoId, githubRepoId)))
    .limit(1);

  return ownedStar?.id;
}

async function findOwnedTag(
  userId: string,
  tagId: string
): Promise<UserTagRecord | undefined> {
  const [ownedTag] = await db
    .select()
    .from(userTag)
    .where(and(eq(userTag.userId, userId), eq(userTag.id, tagId)))
    .limit(1);

  return ownedTag;
}

export const databaseStarTagAssignmentStore: StarTagAssignmentStore = {
  assign: async (userId, githubRepoId, tagId) => {
    const [ownedStarId, ownedTag] = await Promise.all([
      findOwnedStarId(userId, githubRepoId),
      findOwnedTag(userId, tagId),
    ]);

    let assignedTag: UserTagRecord | undefined;

    if (ownedStarId !== undefined && ownedTag !== undefined) {
      await db
        .insert(starTag)
        .values({
          userId,
          starId: ownedStarId,
          tagId: ownedTag.id,
        })
        .onConflictDoNothing({ target: [starTag.starId, starTag.tagId] });
      assignedTag = ownedTag;
    }

    return assignedTag;
  },

  remove: async (userId, githubRepoId, tagId) => {
    const ownedStarId = await findOwnedStarId(userId, githubRepoId);

    if (ownedStarId === undefined) {
      return false;
    }

    const deletedAssignments = await db
      .delete(starTag)
      .where(
        and(
          eq(starTag.userId, userId),
          eq(starTag.starId, ownedStarId),
          eq(starTag.tagId, tagId)
        )
      )
      .returning({ tagId: starTag.tagId });

    return deletedAssignments.length > 0;
  },
};
