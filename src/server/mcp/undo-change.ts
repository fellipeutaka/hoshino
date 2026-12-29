import {
  and,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  notExists,
  or,
  sql,
} from "drizzle-orm";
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
import { isTagNameConflict } from "#/server/tags/user-tag.ts";

import { retained } from "./retention.ts";
import { restoreDeletedTag } from "./tag-deletion.ts";
import { undoAssignments } from "./undo-assignments.ts";
import { undoRename } from "./undo-rename.ts";

export type UndoResult =
  /** Counts assignments. Creating a tag has none. */
  | { status: "undone"; reversed: number; skipped: number }
  /** Every assignment was edited since. */
  | { status: "conflict"; reason: "edited"; skipped: number }
  /** About the tag a change created. */
  | { status: "conflict"; reason: "changed" | "deleted" }
  /** Counts every repository, including private and inactive ones. */
  | { status: "conflict"; reason: "in_use"; repositories: number }
  /** Another tag now has the name a renamed or deleted one would get back. */
  | { status: "conflict"; reason: "name_taken" };

/** Delete the tags a change created if they are unchanged and unused. */
function undoCreatedTags(
  userId: string,
  changeId: string,
  open: SQL
): BatchItem<"sqlite">[] {
  const createdHere = and(
    eq(agentChangeTag.changeId, changeId),
    eq(agentChangeTag.effect, "created")
  );

  const untouched = db
    .select({ id: userTag.id })
    .from(userTag)
    .where(
      and(
        eq(userTag.id, agentChangeTag.tagId),
        eq(userTag.userId, userId),
        eq(userTag.revision, agentChangeTag.revision),
        notExists(
          db
            .select({ starId: starTag.starId })
            .from(starTag)
            .where(eq(starTag.tagId, agentChangeTag.tagId))
        )
      )
    );

  return [
    db
      .update(agentChangeTag)
      .set({ undone: true })
      .where(and(createdHere, open, exists(untouched))),
    db.delete(userTag).where(
      and(
        eq(userTag.userId, userId),
        inArray(
          userTag.id,
          db
            .select({ id: agentChangeTag.tagId })
            .from(agentChangeTag)
            .where(and(createdHere, eq(agentChangeTag.undone, true), open))
        )
      )
    ),
    db
      .update(agentChangeTag)
      .set({
        kept: exists(
          db
            .select({ id: userTag.id })
            .from(userTag)
            .where(
              and(
                eq(userTag.id, agentChangeTag.tagId),
                eq(userTag.userId, userId)
              )
            )
        ),
      })
      .where(and(createdHere, open)),
  ];
}

async function undoEffects(
  userId: string,
  changeId: string
): Promise<UndoResult | undefined> {
  const change = and(
    eq(agentChange.id, changeId),
    eq(agentChange.userId, userId),
    retained(agentChange.createdAt)
  );

  const stillOpen = and(change, isNull(agentChange.undoneAt));

  const open = exists(
    db.select({ id: agentChange.id }).from(agentChange).where(stillOpen)
  );

  const assignments = (undone?: boolean) =>
    db
      .select({ count: sql<number>`count(*)`.as("count") })
      .from(agentChangeAssignment)
      .where(
        and(
          eq(agentChangeAssignment.changeId, changeId),
          undone === undefined
            ? undefined
            : eq(agentChangeAssignment.undone, undone)
        )
      );

  const undoneTags = db
    .select({ tagId: agentChangeTag.tagId })
    .from(agentChangeTag)
    .where(
      and(
        eq(agentChangeTag.changeId, changeId),
        eq(agentChangeTag.undone, true)
      )
    );

  const restored = await restoreDeletedTag(userId, changeId, open);

  const [[before]] = await db.batch([
    db
      .select({
        // D1 batches merge columns that share a name, so give these their own.
        assignments: sql<number>`${assignments()}`.as("assignments"),
        leftAt: sql<number | null>`${agentChangeTag.revision}`.as("left_at"),
        revision: sql<number | null>`${userTag.revision}`.as("current"),
        repositories:
          sql<number>`(select count(*) from ${starTag} where ${starTag.tagId} = ${agentChangeTag.tagId})`.as(
            "repositories"
          ),
      })
      .from(agentChange)
      .leftJoin(
        agentChangeTag,
        and(
          eq(agentChangeTag.changeId, agentChange.id),
          eq(agentChangeTag.effect, "created")
        )
      )
      .leftJoin(
        userTag,
        and(eq(userTag.id, agentChangeTag.tagId), eq(userTag.userId, userId))
      )
      .where(change),
    // A deleted tag first, so its assignments have something to return to.
    ...restored,
    // Assignments first, so a tag created with them is unused afterwards.
    ...undoAssignments(userId, changeId, open),
    ...undoCreatedTags(userId, changeId, open),
    db
      .update(agentChange)
      .set({
        undoneAt: new Date(),
        reversedCount: sql`${assignments(true)}`,
        skippedCount: sql`${assignments(false)}`,
      })
      .where(
        and(stillOpen, or(sql`${assignments(true)} > 0`, exists(undoneTags)))
      ),
  ]);

  if (!before) {
    return undefined;
  }

  // Never changes again once the change is closed.
  const closed = await db.query.agentChange.findFirst({
    columns: { reversedCount: true, skippedCount: true },
    where: and(eq(agentChange.id, changeId), isNotNull(agentChange.undoneAt)),
  });

  if (closed) {
    return {
      status: "undone",
      reversed: closed.reversedCount,
      skipped: closed.skippedCount,
    };
  }

  if (before.assignments > 0) {
    return {
      status: "conflict",
      reason: "edited",
      skipped: before.assignments,
    };
  }

  if (before.revision === null) {
    return { status: "conflict", reason: "deleted" };
  }

  return before.revision === before.leftAt
    ? {
        status: "conflict",
        reason: "in_use",
        repositories: before.repositories,
      }
    : { status: "conflict", reason: "changed" };
}

/**
 * Undo what is left of an agent's change and keep every later edit. If nothing
 * is left, the change stays open, so the owner can resolve the conflict and try
 * again. Otherwise it is final, even when parts were skipped.
 *
 * One batch decides and acts, so no edit can slip between. Each kind of effect
 * first marks its rows as undone where nothing was edited, then reverses the
 * marked ones. The last statement closes the change.
 */
export async function undoChange(
  userId: string,
  changeId: string
): Promise<UndoResult | undefined> {
  try {
    return (
      (await undoRename(userId, changeId)) ??
      (await undoEffects(userId, changeId))
    );
  } catch (error) {
    // Restoring a tag or its name must never replace another tag.
    if (error instanceof Error && isTagNameConflict(error)) {
      return { status: "conflict", reason: "name_taken" };
    }

    throw error;
  }
}
