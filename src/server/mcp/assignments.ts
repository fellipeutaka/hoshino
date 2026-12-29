import { and, eq, isNotNull, isNull, notExists, or, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentChangeAssignment,
  agentChangeTag,
  star,
  starTag,
  userTag,
} from "#/db/schema.ts";
import { supersedeRemovals } from "#/server/tags/star-tag.ts";

import { starsReadableNow } from "./access.ts";
import type { AgentConnection } from "./access.ts";
import { recordChange } from "./history.ts";
import {
  findRepository,
  repositoryNotFound,
  repositoryReferenceSchema,
} from "./repositories.ts";
import { findTags, tagReferenceSchema } from "./tags.ts";
import {
  idempotencyKeySchema,
  StaleTargetsError,
  writeOnce,
} from "./writes.ts";

export const assignmentsInputSchema = z.strictObject({
  assignments: z
    .array(
      z.strictObject({
        repository: repositoryReferenceSchema,
        tags: z
          .array(tagReferenceSchema)
          .min(1)
          .max(20)
          .describe("1 to 20 tags for this repository, by ID or name"),
      })
    )
    .length(1, "Change one repository per call.")
    .describe("The repository to change and its tags. One per call."),
  idempotencyKey: idempotencyKeySchema,
});

export const assignmentsOutputSchema = z.object({
  matched: z.int().describe("Repositories the request selected"),
  changed: z.int().describe("Repositories that gained or lost a tag"),
  unchanged: z.int().describe("Repositories that were already as requested"),
  operationId: z
    .string()
    .nullable()
    .describe(
      "Identifies this change in the user's Hoshino activity. Null when nothing changed."
    ),
});

type Tool = "assign_tags" | "unassign_tags";

interface Target {
  starId: string;
  tagIds: string[];
}

/** One row per repository and tag. Takes one parameter, whatever the length. */
function requestedLinks(targets: Target[]) {
  return {
    rows: sql`json_each(${JSON.stringify(targets)}) as target, json_each(target.value, '$.tagIds') as wanted`,
    starId: sql<string>`target.value ->> 'starId'`,
    tagId: sql<string>`wanted.value`,
  };
}

/** Whether the connection can still change every target when this runs. */
function targetsAvailable(connection: AgentConnection, targets: Target[]) {
  const { rows, starId, tagId } = requestedLinks(targets);

  return notExists(
    db
      .select({ starId })
      .from(rows)
      .leftJoin(star, and(eq(star.id, starId), starsReadableNow(connection)))
      .leftJoin(
        userTag,
        and(eq(userTag.id, tagId), eq(userTag.userId, connection.userId))
      )
      .where(or(isNull(star.id), isNull(userTag.id)))
  );
}

/**
 * Record the links that really change and then change exactly those. Links that
 * are already as requested leave no trace.
 */
function changeLinks(
  connection: AgentConnection,
  changeId: string,
  tool: Tool,
  targets: Target[]
): BatchItem<"sqlite">[] {
  const { userId } = connection;
  const { rows, starId, tagId } = requestedLinks(targets);
  const adds = tool === "assign_tags";
  const inChange = eq(agentChangeAssignment.changeId, changeId);

  const changedLinks = db
    .select({
      starId: agentChangeAssignment.starId,
      tagId: agentChangeAssignment.tagId,
    })
    .from(agentChangeAssignment)
    .where(inChange);

  return [
    ...recordChange(connection, { id: changeId, operation: tool, tags: [] }),
    db.insert(agentChangeAssignment).select(
      db
        .select({
          changeId: sql<string>`${changeId}`.as("change_id"),
          starId: starId.as("star_id"),
          tagId: tagId.as("tag_id"),
          effect: sql<"added" | "removed">`${adds ? "added" : "removed"}`.as(
            "effect"
          ),
          linkedBy: sql<string | null>`${starTag.changeId}`.as("linked_by"),
          supersededBy: sql<null>`null`.as("superseded_by"),
          undone: sql<boolean>`0`.as("undone"),
        })
        .from(rows)
        .leftJoin(
          starTag,
          and(eq(starTag.starId, starId), eq(starTag.tagId, tagId))
        )
        .where(adds ? isNull(starTag.tagId) : isNotNull(starTag.tagId))
    ),
    ...(adds
      ? [
          supersedeRemovals(changedLinks, changeId),
          db.insert(starTag).select(
            db
              .select({
                userId: sql<string>`${userId}`.as("user_id"),
                starId: agentChangeAssignment.starId,
                tagId: agentChangeAssignment.tagId,
                createdAt:
                  sql<Date>`${sql.param(new Date(), starTag.createdAt)}`.as(
                    "created_at"
                  ),
                changeId: agentChangeAssignment.changeId,
              })
              .from(agentChangeAssignment)
              .where(inChange)
          ),
        ]
      : [
          db
            .delete(starTag)
            .where(
              sql`(${starTag.starId}, ${starTag.tagId}) in ${changedLinks}`
            ),
        ]),
    // Only tags that gained or lost a repository, named as they are right now.
    db.insert(agentChangeTag).select(
      db
        .select({
          changeId: sql<string>`${changeId}`.as("change_id"),
          tagId: sql<string>`${userTag.id}`.as("tag_id"),
          name: userTag.name,
          previousName: sql<null>`null`.as("previous_name"),
          effect: sql<"none">`'none'`.as("effect"),
          revision: userTag.revision,
          undone: sql<boolean>`0`.as("undone"),
        })
        .from(userTag)
        .where(
          and(
            eq(userTag.userId, userId),
            sql`${userTag.id} in (select ${agentChangeAssignment.tagId} from ${agentChangeAssignment} where ${inChange})`
          )
        )
    ),
    db
      .update(agentChange)
      .set({
        repositoryCount: sql`(select count(distinct ${agentChangeAssignment.starId}) from ${agentChangeAssignment} where ${inChange})`,
      })
      .where(eq(agentChange.id, changeId)),
    // History has no entry for a request that changed nothing.
    db
      .delete(agentChange)
      .where(
        and(eq(agentChange.id, changeId), eq(agentChange.repositoryCount, 0))
      ),
  ];
}

/** Add or remove tags on repositories, all of them or none. */
export async function changeAssignments(
  tool: Tool,
  input: z.output<typeof assignmentsInputSchema>,
  connection: AgentConnection
) {
  const findTargets = async () =>
    await Promise.all(
      input.assignments.map(async ({ repository, tags }): Promise<Target> => {
        const { id } = await findRepository(repository, connection);
        // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- A repository out of reach gives one answer, whichever tags exist.
        const found = await findTags(tags, connection);

        return { starId: id, tagIds: found.map((tag) => tag.id) };
      })
    );

  try {
    return await writeOnce(
      connection,
      { tool, input, output: assignmentsOutputSchema },
      async () => {
        const targets = await findTargets();
        const changeId = crypto.randomUUID();
        const matched = targets.length;
        const change = sql`from ${agentChange} where ${eq(agentChange.id, changeId)}`;
        const changed = sql`coalesce((select ${agentChange.repositoryCount} ${change}), 0)`;

        return {
          guard: targetsAvailable(connection, targets),
          statements: changeLinks(connection, changeId, tool, targets),
          result: sql`json_object('matched', ${matched}, 'changed', ${changed}, 'unchanged', ${matched} - ${changed}, 'operationId', (select ${agentChange.id} ${change}))`,
        };
      }
    );
  } catch (error) {
    if (!(error instanceof StaleTargetsError)) {
      throw error;
    }

    // Says which target is gone, unless only a permission changed since.
    await findTargets();

    throw repositoryNotFound();
  }
}
