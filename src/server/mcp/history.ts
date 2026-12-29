import {
  and,
  desc,
  eq,
  exists,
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
  agentChangeTag,
  agentConfirmation,
  agentWriteReceipt,
  oauthConsent,
  starTag,
  userTag,
} from "#/db/schema.ts";

import type { AgentConnection } from "./access.ts";
import { answerable, expired, retained } from "./retention.ts";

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
    with: { tags: true },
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
        tags,
      }) => ({
        id,
        clientName,
        connectedAt,
        operation,
        changedAt: createdAt,
        undoneAt,
        tags: tags.map(({ tagId, name, previousName }) => ({
          id: tagId,
          name,
          ...(previousName !== null && { previousName }),
        })),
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
  | { status: "undone" }
  | { status: "conflict"; reason: "changed" | "deleted" }
  /** Counts every repository, including private and inactive ones. */
  | { status: "conflict"; reason: "in_use"; repositories: number };

/**
 * Undo the creation of a tag if the tag is unchanged and unused. The answer
 * describes the state the same batch acted on, so no edit can slip between.
 */
export async function undoChange(
  userId: string,
  changeId: string
): Promise<UndoResult | undefined> {
  const change = and(
    eq(agentChange.id, changeId),
    eq(agentChange.userId, userId),
    retained(agentChange.createdAt)
  );

  const createdTag = and(
    eq(agentChangeTag.changeId, changeId),
    eq(agentChangeTag.effect, "created"),
    eq(agentChangeTag.tagId, userTag.id),
    eq(agentChangeTag.revision, userTag.revision)
  );

  const assignments = db
    .select({ starId: starTag.starId })
    .from(starTag)
    .where(eq(starTag.tagId, userTag.id));

  const [[found]] = await db.batch([
    db
      .select({
        undoneAt: agentChange.undoneAt,
        // D1 batches merge columns that share a name, so give these their own.
        leftAt: sql<number>`${agentChangeTag.revision}`.as("left_at"),
        revision: sql<number | null>`${userTag.revision}`.as("current"),
        repositories:
          sql<number>`(select count(*) from ${starTag} where ${starTag.tagId} = ${agentChangeTag.tagId})`.as(
            "repositories"
          ),
      })
      .from(agentChange)
      .innerJoin(agentChangeTag, eq(agentChangeTag.changeId, agentChange.id))
      .leftJoin(
        userTag,
        and(
          eq(userTag.id, agentChangeTag.tagId),
          eq(userTag.userId, agentChange.userId)
        )
      )
      .where(change),
    db
      .update(agentChange)
      .set({ undoneAt: new Date() })
      .where(
        and(
          change,
          isNull(agentChange.undoneAt),
          exists(
            db
              .select({ id: userTag.id })
              .from(userTag)
              .innerJoin(agentChangeTag, createdTag)
              .where(and(eq(userTag.userId, userId), notExists(assignments)))
          )
        )
      ),
    db.delete(userTag).where(
      and(
        eq(userTag.userId, userId),
        exists(
          db
            .select({ id: agentChange.id })
            .from(agentChange)
            .innerJoin(agentChangeTag, createdTag)
            .where(and(change, isNotNull(agentChange.undoneAt)))
        ),
        notExists(assignments)
      )
    ),
  ]);

  if (!found) {
    return undefined;
  }

  const { undoneAt, leftAt, revision, repositories } = found;

  if (undoneAt) {
    return { status: "undone" };
  }

  if (revision === null) {
    return { status: "conflict", reason: "deleted" };
  }

  if (revision !== leftAt) {
    return { status: "conflict", reason: "changed" };
  }

  return repositories > 0
    ? { status: "conflict", reason: "in_use", repositories }
    : { status: "undone" };
}

/** Erase what no read returns anymore. */
export function removeExpiredHistory() {
  return [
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
    db.delete(agentChange).where(expired(agentChange.createdAt)),
    db.delete(agentWriteReceipt).where(expired(agentWriteReceipt.createdAt)),
  ] as const;
}
