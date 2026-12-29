import { and, eq, exists } from "drizzle-orm";
import { z } from "zod";

import { db } from "#/db/index.ts";
import { agentContinuation } from "#/db/schema.ts";
import { findStarIds } from "#/server/stars/library.ts";
import { resolveUserTags } from "#/server/tags/user-tag.ts";

import { agentAccess } from "./access.ts";
import type { AgentConnection } from "./access.ts";
import { batchLimit } from "./assignment-plan.ts";
import type {
  ResolvedAssignmentPlan,
  FrozenSelection,
  SelectionBatch,
} from "./assignment-plan.ts";
import { continuable, continuationLifetime } from "./retention.ts";
import { tagSchema } from "./tags.ts";
import { ToolError } from "./tools/tool-error.ts";

type Tool = (typeof agentContinuation.$inferSelect)["operation"];

export const progressSchema = z.object({
  total: z
    .int()
    .describe("Repositories that matched when the first batch began"),
  completed: z.int().describe("Changed or already as requested so far"),
  remaining: z.int(),
  continuation: z
    .string()
    .nullable()
    .describe(
      "Send this to the same tool to change the next batch. Null when nothing remains."
    ),
  expiresAt: z.iso.datetime().describe("When the continuation stops working"),
});

export function progressOf({
  continuationId,
  createdAt,
  total,
  to,
}: SelectionBatch): z.infer<typeof progressSchema> {
  return {
    total,
    completed: to,
    remaining: total - to,
    continuation: to < total ? continuationId : null,
    expiresAt: new Date(
      createdAt.getTime() + continuationLifetime
    ).toISOString(),
  };
}

export const frozenSelectionSchema = z.object({
  githubRepoIds: z.array(z.int()),
  tags: z.array(tagSchema),
}) satisfies z.ZodType<FrozenSelection>;

// One message for every cause, so it never tells whether another connection
// has a selection with this ID.
function invalidContinuation() {
  return new ToolError(
    "invalid_continuation",
    "This continuation does not exist or has ended. It works only for the connection and tool that returned it, for 24 hours. Batches that already succeeded stay as they are. Start again with filters to change what still matches."
  );
}

export function unavailableRepositories() {
  return new ToolError(
    "unavailable_repositories",
    "A repository in this batch is unavailable. Nothing in this batch changed. Retry the same continuation when access is restored."
  );
}

/** Match the selection if this connection can continue it with this tool. */
function continuationOf(
  { connectionId }: AgentConnection,
  tool: Tool,
  id: string
) {
  return and(
    eq(agentContinuation.id, id),
    eq(agentContinuation.connectionId, connectionId),
    eq(agentContinuation.operation, tool),
    continuable(agentContinuation.createdAt)
  );
}

/**
 * Plan the next batch of a saved selection. It holds the next repositories in
 * the saved order and nothing else: new matches never join, and nothing takes
 * the place of a repository that is gone.
 */
export async function planNextBatch(
  tool: Tool,
  continuation: string,
  connection: AgentConnection
): Promise<ResolvedAssignmentPlan> {
  const [saved] = await db
    .select()
    .from(agentContinuation)
    .where(continuationOf(connection, tool, continuation));

  if (!saved) {
    throw invalidContinuation();
  }

  if (
    saved.requiresPrivate &&
    !connection.permissions.includes("stars:read:private")
  ) {
    throw unavailableRepositories();
  }

  const batch = {
    continuationId: saved.id,
    createdAt: saved.createdAt,
    total: saved.total,
    from: saved.position,
    to: Math.min(saved.position + batchLimit, saved.total),
  };

  // Finished by an earlier call. Asking again is harmless.
  if (saved.selection === null) {
    return {
      requiresPrivate: saved.requiresPrivate,
      targets: [],
      newTags: [],
      names: [],
      revisions: new Map(),
      batch,
    };
  }

  const { githubRepoIds, tags } = frozenSelectionSchema.parse(
    JSON.parse(saved.selection)
  );

  const tagIds = tags.map(({ id }) => id);
  const current = await resolveUserTags(connection.userId, tagIds);
  // Another tag can have the ID of a deleted one as its name.
  const deleted = tags.filter(({ id }) => current.get(id)?.id !== id);

  if (deleted.length) {
    throw new ToolError(
      "tag_not_found",
      "The tags in unknownTags were deleted after the first batch, so this selection cannot continue. Hoshino does not create them again. Ask the user before you start a new request with other tags.",
      { unknownTags: deleted.map(({ name }) => name) }
    );
  }

  const { found, includesPrivate } = await findStarIds(
    agentAccess(connection),
    githubRepoIds
      .slice(batch.from, batch.to)
      .map((githubRepoId) => ({ githubRepoId }))
  );

  const starIds = found.flat();

  if (starIds.length !== batch.to - batch.from) {
    throw unavailableRepositories();
  }

  return {
    requiresPrivate: saved.requiresPrivate || includesPrivate,
    targets: starIds.map((starId) => ({ starId, tagIds })),
    newTags: [],
    names: [],
    revisions: new Map(
      [...current.values()].map(({ id, revision }) => [id, revision])
    ),
    batch,
  };
}

/**
 * Save the selection with its first batch, or move past a later one. Commit
 * both parts with the changes of that batch. The guard fails if another call
 * has moved on since the batch was planned.
 */
export function saveProgress(
  tool: Tool,
  { continuationId, createdAt, total, from, to, selection }: SelectionBatch,
  connection: AgentConnection,
  requiresPrivate: boolean
) {
  if (selection) {
    return {
      statement: db.insert(agentContinuation).values({
        id: continuationId,
        connectionId: connection.connectionId,
        operation: tool,
        requiresPrivate,
        selection: JSON.stringify(selection),
        total,
        position: to,
        createdAt,
      }),
    };
  }

  const planned = and(
    continuationOf(connection, tool, continuationId),
    eq(agentContinuation.position, from)
  );

  return {
    guard: exists(
      db
        .select({ id: agentContinuation.id })
        .from(agentContinuation)
        .where(planned)
    ),
    statement: db
      .update(agentContinuation)
      .set({
        requiresPrivate,
        position: to,
        ...(to === total && { selection: null }),
      })
      // The guard already checked expiry in this transaction. Crossing the
      // deadline after it passes must still advance the position.
      .where(eq(agentContinuation.id, continuationId)),
  };
}
