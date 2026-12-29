import { and, desc, eq, lt, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentChangeTag,
  oauthConsent,
  userTag,
} from "#/db/schema.ts";

import type { AgentConnection } from "./access.ts";
import { retained } from "./retention.ts";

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
