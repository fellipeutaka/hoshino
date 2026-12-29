import { and, eq, exists, isNull, notExists, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentChangeAssignment,
  star,
  starTag,
  userTag,
} from "#/db/schema.ts";

import { retained } from "./retention.ts";

const { starId, tagId, effect, linkedBy, supersededBy, undone } =
  agentChangeAssignment;

/**
 * Reverse the assignments of a change that nobody edited since. `open` holds
 * only until the change counts as undone, so asking again reverses nothing.
 */
export function undoAssignments(
  userId: string,
  changeId: string,
  open: SQL
): BatchItem<"sqlite">[] {
  const inChange = eq(agentChangeAssignment.changeId, changeId);

  const link = (addedBy?: string) =>
    db
      .select({ tagId: starTag.tagId })
      .from(starTag)
      .where(
        and(
          eq(starTag.starId, starId),
          eq(starTag.tagId, tagId),
          addedBy === undefined ? undefined : eq(starTag.changeId, addedBy)
        )
      );

  const tag = db
    .select({ id: userTag.id })
    .from(userTag)
    .where(and(eq(userTag.id, tagId), eq(userTag.userId, userId)));

  const repository = db
    .select({ id: star.id })
    .from(star)
    .where(and(eq(star.id, starId), eq(star.userId, userId)));

  const marked = (direction: "added" | "removed") =>
    and(inChange, eq(effect, direction), eq(undone, true), open);

  const markedAdditions = db
    .select({ starId, tagId })
    .from(agentChangeAssignment)
    .where(marked("added"));

  return [
    db
      .update(agentChangeAssignment)
      .set({ undone: true })
      .where(
        and(
          inChange,
          open,
          or(
            and(
              eq(effect, "added"),
              // Someone who added the link again owns it now.
              exists(link(changeId))
            ),
            and(
              eq(effect, "removed"),
              isNull(supersededBy),
              notExists(link()),
              exists(tag),
              exists(repository)
            )
          )
        )
      ),
    db
      .delete(starTag)
      .where(sql`(${starTag.starId}, ${starTag.tagId}) in ${markedAdditions}`),
    // These links are absent again, as an earlier removal had left them.
    db
      .update(agentChangeAssignment)
      .set({ supersededBy: null })
      .where(
        and(
          sql`${effect} = 'removed' and ${undone} = 0`,
          eq(supersededBy, changeId),
          sql`(${starId}, ${tagId}) in ${markedAdditions}`
        )
      ),
    db.insert(starTag).select(
      db
        .select({
          userId: sql<string>`${userId}`.as("user_id"),
          starId,
          tagId,
          createdAt: sql<Date>`${sql.param(new Date(), starTag.createdAt)}`.as(
            "created_at"
          ),
          // Only an addition still in Activity can be undone again.
          changeId: sql<string | null>`${db
            .select({ id: agentChange.id })
            .from(agentChange)
            .where(
              and(eq(agentChange.id, linkedBy), retained(agentChange.createdAt))
            )}`.as("change_id"),
        })
        .from(agentChangeAssignment)
        .where(marked("removed"))
    ),
  ];
}
