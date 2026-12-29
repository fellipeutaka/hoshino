import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";

import { db } from "#/db/index.ts";
import {
  agentChange,
  agentChangeAssignment,
  agentChangeTag,
  starTag,
  userTag,
} from "#/db/schema.ts";
import { valueList } from "#/db/value-list.ts";
import { supersedeRemovals } from "#/server/tags/star-tag.ts";
import { insertUserTags, isTagNameConflict } from "#/server/tags/user-tag.ts";

import { targetsReadableNow } from "./access.ts";
import type { AgentConnection } from "./access.ts";
import { planAssignments, selectRepositories } from "./assignment-plan.ts";
import type { AssignmentPlan, AssignmentsInput } from "./assignment-plan.ts";
import {
  planNextBatch,
  progressOf,
  progressSchema,
  saveProgress,
  unavailableRepositories,
} from "./continuations.ts";
import { recordChange } from "./history.ts";
import { openPreview, refusePreview, storePreview } from "./previews.ts";
import { repositoryNotFound } from "./repositories.ts";
import { tagSchema } from "./tags.ts";
import { ToolError } from "./tools/tool-error.ts";
import { StaleTargetsError, writeOnce } from "./writes.ts";

/** With `preview`, the counts are what would change. Nothing has. */
export const assignmentsOutputSchema = z.object({
  matched: z.int().describe("Repositories the request selected"),
  changed: z.int().describe("Repositories that gained or lost a tag"),
  unchanged: z.int().describe("Repositories that were already as requested"),
  createdTags: z
    .array(tagSchema)
    // Results stored before batches do not have it.
    .default([])
    .describe("Tags created because of createMissingTags"),
  operationId: z
    .string()
    .nullable()
    .describe(
      "Identifies this change in the user's Hoshino activity. Null when nothing changed."
    ),
  progress: progressSchema
    .optional()
    .describe("Only when the filters matched more than one call can change"),
  preview: z
    .object({
      id: z.string().describe("Send as previewId to apply exactly this"),
      expiresAt: z.iso.datetime(),
      newTags: z
        .array(z.string())
        .describe("Names of the tags that would be created"),
    })
    .optional()
    .describe(
      "Only for a dryRun. Nothing changed yet, and the counts say what would."
    ),
});

type Tool = "assign_tags" | "unassign_tags";

type Targets = AssignmentPlan["targets"];

/** One row per repository and tag. Takes one parameter, whatever the length. */
function requestedLinks(targets: Targets) {
  return {
    rows: sql`json_each(${JSON.stringify(targets)}) as target, json_each(target.value, '$.tagIds') as wanted`,
    starId: sql<string>`target.value ->> 'starId'`,
    tagId: sql<string>`wanted.value`,
  };
}

/** Whether the connection can still change every target when this runs. */
function planHolds(
  connection: AgentConnection,
  { targets, newTags, batch }: AssignmentPlan
) {
  const planned = new Set(newTags.map(({ id }) => id));

  // This runs before the new tags exist.
  const tagIds = new Set(
    targets.flatMap((target) => target.tagIds.filter((id) => !planned.has(id)))
  );

  return and(
    targetsReadableNow(connection, targets, batch?.selection),
    sql`(select count(*) from ${userTag} where ${userTag.userId} = ${connection.userId} and ${inArray(userTag.id, valueList([...tagIds]))}) = ${tagIds.size}`
  );
}

/**
 * Create the new tags, record the links that really change and then change
 * exactly those. Links that are already as requested leave no trace.
 */
function changeLinks(
  connection: AgentConnection,
  changeId: string,
  tool: Tool,
  { targets, newTags }: AssignmentPlan
): BatchItem<"sqlite">[] {
  const { userId } = connection;
  const { rows, starId, tagId } = requestedLinks(targets);
  const adds = tool === "assign_tags";
  const inChange = eq(agentChangeAssignment.changeId, changeId);

  const isLinked = and(eq(starTag.starId, starId), eq(starTag.tagId, tagId));

  const requested = db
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
    .from(rows);

  const changedLinks = db
    .select({
      starId: agentChangeAssignment.starId,
      tagId: agentChangeAssignment.tagId,
    })
    .from(agentChangeAssignment)
    .where(inChange);

  return [
    ...(newTags.length ? [insertUserTags(userId, newTags)] : []),
    ...recordChange(connection, { id: changeId, operation: tool, tags: [] }),
    // The cross join keeps its order. SQLite would otherwise compare every tag of
    // a repository with every requested one.
    db
      .insert(agentChangeAssignment)
      .select(
        adds
          ? requested.leftJoin(starTag, isLinked).where(isNull(starTag.tagId))
          : requested.crossJoin(starTag).where(isLinked)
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
          effect: sql<
            "created" | "none"
          >`case when ${inArray(userTag.id, valueList(newTags.map(({ id }) => id)))} then 'created' else 'none' end`.as(
            "effect"
          ),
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

/** Commit a plan as it is, or nothing if any of it is no longer possible. */
function applyPlan(
  tool: Tool,
  plan: AssignmentPlan,
  connection: AgentConnection,
  condition?: SQL
) {
  const changeId = crypto.randomUUID();
  const matched = plan.targets.length;
  const change = sql`from ${agentChange} where ${eq(agentChange.id, changeId)}`;
  const progress = plan.batch && saveProgress(tool, plan.batch, connection);

  const reported = plan.batch
    ? sql`, 'progress', json(${JSON.stringify(progressOf(plan.batch))})`
    : sql``;

  const changed = sql`coalesce((select ${agentChange.repositoryCount} ${change}), 0)`;

  return {
    guard: and(planHolds(connection, plan), progress?.guard, condition),
    statements: [
      ...changeLinks(connection, changeId, tool, plan),
      ...(progress ? [progress.statement] : []),
    ],
    result: sql`json_object('matched', ${matched}, 'changed', ${changed}, 'unchanged', ${matched} - ${changed}, 'createdTags', json(${JSON.stringify(plan.newTags)}), 'operationId', (select ${agentChange.id} ${change})${reported})`,
  };
}

/** Whether the library changed between planning and committing. */
function isOutdated(error: Error) {
  return (
    error instanceof StaleTargetsError ||
    // Someone else has just created one of the new tags.
    isTagNameConflict(error)
  );
}

/**
 * Apply a preview as it was shown, or nothing. Never plans again: that could
 * select something nobody has seen.
 */
async function applyPreview(
  tool: Tool,
  input: { previewId: string; idempotencyKey: string },
  connection: AgentConnection
) {
  const { previewId } = input;

  try {
    return await writeOnce(
      connection,
      { tool, input, output: assignmentsOutputSchema },
      async () => {
        const preview = await openPreview(tool, previewId, connection);

        const { statements, ...write } = applyPlan(
          tool,
          preview.plan,
          connection,
          preview.unchanged
        );

        return { ...write, statements: [...statements, preview.discard] };
      }
    );
  } catch (error) {
    if (error instanceof Error && isOutdated(error)) {
      throw await refusePreview(tool, previewId, connection);
    }

    throw error;
  }
}

/** Add or remove tags on repositories, all of them or none. */
export async function changeAssignments(
  tool: Tool,
  { dryRun, previewId, idempotencyKey, ...request }: AssignmentsInput,
  connection: AgentConnection
): Promise<z.output<typeof assignmentsOutputSchema>> {
  const { continuation } = request;
  let planned = 0;
  let selection: Awaited<ReturnType<typeof selectRepositories>> | undefined;

  async function planBatch() {
    if (continuation !== undefined) {
      return await planNextBatch(tool, continuation, connection);
    }

    // A tag race can require another plan. Never select replacement targets.
    selection ??= await selectRepositories(request, connection);

    return await planAssignments(request, connection, selection);
  }

  if (dryRun) {
    return await storePreview(tool, await planBatch(), connection);
  }

  if (idempotencyKey === undefined) {
    throw new ToolError(
      "invalid_input",
      "Send an idempotencyKey. Only a dryRun works without one."
    );
  }

  if (previewId !== undefined) {
    return await applyPreview(tool, { previewId, idempotencyKey }, connection);
  }

  const input = { ...request, idempotencyKey };

  async function attempt(retries: number) {
    const previous = planned;

    try {
      return await writeOnce(
        connection,
        { tool, input, output: assignmentsOutputSchema },
        async () => {
          const plan = await planBatch();
          planned = plan.batch?.from ?? 0;

          return applyPlan(tool, plan, connection);
        }
      );
    } catch (error) {
      if (!(error instanceof Error && isOutdated(error))) {
        throw error;
      }

      // Nothing was written. Planning again either works or says what is gone.
      // Losing a batch to another call is progress and ends with the selection.
      if (planned > previous) {
        return await attempt(retries);
      }

      if (retries > 0) {
        return await attempt(retries - 1);
      }

      if (!(error instanceof StaleTargetsError)) {
        throw error;
      }

      // A selected repository or its permission is no longer available.
      throw continuation === undefined
        ? repositoryNotFound()
        : unavailableRepositories();
    }
  }

  return await attempt(2);
}
