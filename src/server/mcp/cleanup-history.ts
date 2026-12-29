import { and, eq, inArray, isNotNull, not, notExists, sql } from "drizzle-orm";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentChangeAssignment,
  agentConfirmation,
  agentContinuation,
  agentPreview,
  agentWriteReceipt,
  starTag,
} from "#/db/schema.ts";

import { abandoned, answerable, expired, previewExpired } from "./retention.ts";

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
