import { and, eq, isNull, sql } from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";

import { db } from "#/db/index.ts";
import { agentChangeAssignment, star, starTag, userTag } from "#/db/schema.ts";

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

/** What `supersededBy` names when the user added the link. */
const webEdit = "web";

/**
 * Mark the agent changes that removed these links as superseded, so undoing
 * them does not bring back a link that was added and removed again since. Every
 * batch that adds links needs this, except undoing the removal itself.
 */
export function supersedeRemovals(links: SQLWrapper, addedBy: string) {
  const { effect, undone, starId, tagId, supersededBy } = agentChangeAssignment;

  return db
    .update(agentChangeAssignment)
    .set({ supersededBy: addedBy })
    .where(
      and(
        // Literals, because SQLite cannot match parameters to a partial index.
        sql`${effect} = 'removed' and ${undone} = 0`,
        sql`(${starId}, ${tagId}) in ${links}`,
        isNull(supersededBy)
      )
    );
}

export const databaseStarTagAssignmentStore: StarTagAssignmentStore = {
  assign: async (userId, githubRepoId, tagId) => {
    const [ownedStarId, ownedTag] = await Promise.all([
      findOwnedStarId(userId, githubRepoId),
      findOwnedTag(userId, tagId),
    ]);

    let assignedTag: UserTagRecord | undefined;

    if (ownedStarId !== undefined && ownedTag !== undefined) {
      const link = { starId: ownedStarId, tagId: ownedTag.id };

      await db.batch([
        db
          .insert(starTag)
          .values({ userId, ...link })
          .onConflictDoNothing({ target: [starTag.starId, starTag.tagId] }),
        supersedeRemovals(
          sql`(values (${link.starId}, ${link.tagId}))`,
          webEdit
        ),
      ]);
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
