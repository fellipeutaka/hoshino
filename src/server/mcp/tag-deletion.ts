import { and, eq, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentChangeAssignment,
  agentChangeTag,
  starTag,
  userTag,
} from "#/db/schema.ts";
import { normalizeUserTagName } from "#/server/tags/user-tag.ts";

/**
 * Delete a tag from the whole library and keep its assignments in the history
 * of the change. Put these after `recordChange`, which reads the tag.
 */
export function deleteRecordedTag(
  userId: string,
  changeId: string,
  tagId: string,
  condition: SQL
): BatchItem<"sqlite">[] {
  return [
    // First, because deleting the tag takes its links with it.
    db.insert(agentChangeAssignment).select(
      db
        .select({
          changeId: sql<string>`${changeId}`.as("change_id"),
          starId: starTag.starId,
          tagId: starTag.tagId,
          effect: sql<"removed">`'removed'`.as("effect"),
          linkedBy: sql<string | null>`${starTag.changeId}`.as("linked_by"),
          supersededBy: sql<null>`null`.as("superseded_by"),
          undone: sql<boolean>`0`.as("undone"),
        })
        .from(starTag)
        .where(
          and(eq(starTag.tagId, tagId), eq(starTag.userId, userId), condition)
        )
    ),
    db
      .update(agentChange)
      .set({
        repositoryCount: sql`(select count(*) from ${agentChangeAssignment} where ${agentChangeAssignment.changeId} = ${changeId})`,
      })
      .where(eq(agentChange.id, changeId)),
    db
      .delete(userTag)
      .where(and(eq(userTag.id, tagId), eq(userTag.userId, userId), condition)),
  ];
}

/**
 * Bring back the tag a change deleted, under its original ID. Put these before
 * `undoAssignments`, which then restores its links. The batch fails if another
 * tag has the name now. `open` holds only until the change counts as undone.
 */
export async function restoreDeletedTag(
  userId: string,
  changeId: string,
  open: SQL
): Promise<BatchItem<"sqlite">[]> {
  const deletedHere = and(
    eq(agentChangeTag.changeId, changeId),
    eq(agentChangeTag.effect, "deleted")
  );

  // A recorded name never changes, so reading it before the batch is safe.
  const [deleted] = await db
    .select({ name: agentChangeTag.name })
    .from(agentChangeTag)
    .where(and(deletedHere, open));

  if (!deleted) {
    return [];
  }

  const now = sql.param(new Date(), userTag.createdAt);

  return [
    db.insert(userTag).select(
      db
        .select({
          id: sql<string>`${agentChangeTag.tagId}`.as("id"),
          userId: sql<string>`${userId}`.as("user_id"),
          name: agentChangeTag.name,
          normalizedName: sql<string>`${normalizeUserTagName(deleted.name)}`.as(
            "normalized_name"
          ),
          // An edit like any other, so nothing from before the deletion fits.
          revision: sql<number>`${agentChangeTag.revision} + 1`.as("revision"),
          createdAt: sql<Date>`${now}`.as("created_at"),
          updatedAt: sql<Date>`${now}`.as("updated_at"),
        })
        .from(agentChangeTag)
        .where(and(deletedHere, open))
    ),
    db
      .update(agentChangeTag)
      .set({ undone: true })
      .where(and(deletedHere, open)),
  ];
}
