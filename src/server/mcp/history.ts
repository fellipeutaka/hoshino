import {
  and,
  desc,
  eq,
  exists,
  inArray,
  isNotNull,
  isNull,
  lt,
  not,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentChangeAssignment,
  agentChangeTag,
  agentConfirmation,
  agentContinuation,
  agentPreview,
  agentWriteReceipt,
  oauthConsent,
  starTag,
  userTag,
} from "#/db/schema.ts";
import { isTagNameConflict } from "#/server/tags/user-tag.ts";

import type { AgentConnection } from "./access.ts";
import {
  abandoned,
  answerable,
  expired,
  previewExpired,
  retained,
} from "./retention.ts";
import { restoreDeletedTag } from "./tag-deletion.ts";
import { undoAssignments } from "./undo-assignments.ts";

type Change = Pick<typeof agentChange.$inferInsert, "id" | "operation"> & {
  tags: (Pick<
    typeof agentChangeTag.$inferInsert,
    "name" | "previousName" | "effect"
  > & {
    id: string;
  })[];
};

/**
 * Describe an agent's change for its owner. Put these after the statements that
 * make the change, in the same batch. The batch fails if the connection is gone
 * or the condition does not hold.
 */
export function recordChange(
  {
    connectionId,
    clientName,
    userId,
  }: Pick<AgentConnection, "connectionId" | "clientName" | "userId">,
  { id, operation, tags }: Change,
  condition?: SQL
): BatchItem<"sqlite">[] {
  return [
    db.insert(agentChange).values({
      id,
      userId,
      clientName,
      connectedAt: sql`${db
        .select({ createdAt: oauthConsent.createdAt })
        .from(oauthConsent)
        .where(and(eq(oauthConsent.id, connectionId), condition))}`,
      operation,
      createdAt: new Date(),
    }),
    ...tags.map(({ id: tagId, name, previousName, effect }) =>
      db.insert(agentChangeTag).values({
        changeId: id,
        tagId,
        name,
        previousName,
        effect,
        revision: sql`${db
          .select({ revision: userTag.revision })
          .from(userTag)
          .where(and(eq(userTag.id, tagId), eq(userTag.userId, userId)))}`,
      })
    ),
  ];
}

type ChangedTag = Pick<
  typeof agentChangeTag.$inferSelect,
  "name" | "effect" | "kept"
>;

/** Names of the tags a change created, or of those that undo left. */
function createdNames(tags: ChangedTag[], leftOnly = false) {
  return tags.flatMap(({ name, effect, kept }) =>
    effect === "created" && (!leftOnly || kept) ? [name] : []
  );
}

const pageSize = 50;

/** Where the next page starts. Several changes can share a time. */
export const historyCursorSchema = z.object({
  changedAt: z.date(),
  id: z.string(),
});

export async function listChanges(
  userId: string,
  cursor?: z.infer<typeof historyCursorSchema>
) {
  const rows = await db.query.agentChange.findMany({
    where: and(
      eq(agentChange.userId, userId),
      retained(agentChange.createdAt),
      cursor &&
        or(
          lt(agentChange.createdAt, cursor.changedAt),
          and(
            eq(agentChange.createdAt, cursor.changedAt),
            lt(agentChange.id, cursor.id)
          )
        )
    ),
    orderBy: [desc(agentChange.createdAt), desc(agentChange.id)],
    // One more tells whether another page follows.
    limit: pageSize + 1,
    with: {
      tags: true,
      // Enough to name the repository when there is only one.
      assignments: {
        columns: {},
        limit: 1,
        with: { star: { columns: { fullName: true } } },
      },
    },
  });

  const changes = rows
    .slice(0, pageSize)
    .map(
      ({
        id,
        clientName,
        connectedAt,
        operation,
        createdAt,
        undoneAt,
        repositoryCount,
        reversedCount,
        skippedCount,
        assignments,
        tags,
      }) => ({
        id,
        clientName,
        connectedAt,
        operation,
        changedAt: createdAt,
        undoneAt,
        /** Assignments, counted when the change was undone. */
        reversed: reversedCount,
        skipped: skippedCount,
        repositories: {
          count: repositoryCount,
          // History can outlive the repository it refers to.
          example: assignments.at(0)?.star?.fullName ?? null,
        },
        tags: tags.map(({ tagId, name, previousName }) => ({
          id: tagId,
          name,
          ...(previousName !== null && { previousName }),
        })),
        /** Names of tags the change created. */
        createdTags: createdNames(tags),
        /** Those that undo kept, because they were edited or are in use. */
        keptTags: undoneAt ? createdNames(tags, true) : [],
      })
    );

  const last = changes.at(-1);

  return {
    changes,
    nextCursor:
      last && rows.length > pageSize
        ? { changedAt: last.changedAt, id: last.id }
        : null,
  };
}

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
    return await undoEffects(userId, changeId);
  } catch (error) {
    // Bringing back a deleted tag never replaces or joins another one.
    if (error instanceof Error && isTagNameConflict(error)) {
      return { status: "conflict", reason: "name_taken" };
    }

    throw error;
  }
}

/** Erase expired plans and receipts separately from potentially large changes. */
export async function removeExpiredHistory() {
  await db.batch([
    db.delete(agentConfirmation).where(expired(agentConfirmation.createdAt)),
    // An unanswered request needs its list of repositories only while it is open.
    db
      .update(agentConfirmation)
      .set({ assignedStars: null })
      .where(
        and(
          isNotNull(agentConfirmation.assignedStars),
          not(answerable(agentConfirmation.createdAt))
        )
      ),
    db.delete(agentContinuation).where(abandoned(agentContinuation.createdAt)),
    db.delete(agentPreview).where(previewExpired(agentPreview.createdAt)),
    db.delete(agentWriteReceipt).where(expired(agentWriteReceipt.createdAt)),
  ]);

  // A single global deletion can have more links than an entire batch.
  // Drain the oldest changes in chunks before allowing the final cascade.
  const oldest = db
    .select({ id: agentChange.id })
    .from(agentChange)
    .where(expired(agentChange.createdAt))
    .orderBy(agentChange.createdAt, agentChange.id)
    .limit(10);

  const links = db
    .select({ id: sql<number>`rowid` })
    .from(agentChangeAssignment)
    .where(inArray(agentChangeAssignment.changeId, oldest))
    .orderBy(
      agentChangeAssignment.changeId,
      agentChangeAssignment.starId,
      agentChangeAssignment.tagId
    )
    .limit(1000);

  await db.batch([
    // Clear only links still owned by these exact changes. The ordered
    // selection is the same for both statements in this transaction.
    db
      .update(starTag)
      .set({ changeId: null })
      .from(agentChangeAssignment)
      .where(
        and(
          inArray(sql`${agentChangeAssignment}.rowid`, links),
          eq(starTag.starId, agentChangeAssignment.starId),
          eq(starTag.tagId, agentChangeAssignment.tagId),
          eq(starTag.changeId, agentChangeAssignment.changeId)
        )
      ),
    db.delete(agentChangeAssignment).where(inArray(sql`rowid`, links)),
    db
      .delete(agentChange)
      .where(
        and(
          inArray(agentChange.id, oldest),
          notExists(
            db
              .select({ id: agentChangeAssignment.changeId })
              .from(agentChangeAssignment)
              .where(eq(agentChangeAssignment.changeId, agentChange.id))
          )
        )
      ),
  ]);
}
