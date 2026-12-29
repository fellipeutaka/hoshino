import { z } from "zod";

import { findMatches } from "#/server/stars/search.ts";
import type { FilterSelection } from "#/server/stars/selection.ts";
import type { UserTagSummary } from "#/server/tags/user-tag.ts";

import { agentAccess } from "./access.ts";
import type { AgentConnection } from "./access.ts";
import { resolveFilters, writeFiltersSchema } from "./filters.ts";
import { findRepositories, repositoryReferenceSchema } from "./repositories.ts";
import { batchTagLimit, findOrPlanTags, tagReferenceSchema } from "./tags.ts";
import { ToolError } from "./tools/tool-error.ts";
import { idempotencyKeySchema } from "./writes.ts";

/** Bounds measured in docs/mcp-limits.md. */
export const batchLimit = 500;
export const linkLimit = 1000;

const batchSize = `At most ${linkLimit} tag assignments and ${batchTagLimit} distinct tags per batch.`;

const batchLimitError = `Change at most ${batchLimit} repositories per call.`;

const tagsSchema = z.array(tagReferenceSchema).min(1).max(20);

/**
 * What an agent can ask to change. Receipts hash this after parsing, so a new
 * field has to be optional and have no default.
 */
const selection = z.strictObject({
  assignments: z
    .array(
      z.strictObject({
        repository: repositoryReferenceSchema,
        tags: tagsSchema.describe(
          "1 to 20 tags for this repository, by ID or name"
        ),
      })
    )
    .min(1)
    .max(batchLimit, batchLimitError)
    .optional()
    .describe(
      `Up to ${batchLimit} repositories, each with its own tags. ${batchSize} Choose one of assignments, repositories, filters or continuation.`
    ),
  repositories: z
    .array(repositoryReferenceSchema)
    .min(1)
    .max(batchLimit, batchLimitError)
    .optional()
    .describe(`Up to ${batchLimit} repositories that all get the same tags`),
  filters: writeFiltersSchema
    .optional()
    .describe(
      `Selects every match, as in search_stars, for the same tags. Needs at least one filter. Matches are fixed before anything changes. With more than ${batchLimit}, this call changes the first ${batchLimit} and progress has the continuation for the rest.`
    ),
  tags: tagsSchema
    .optional()
    .describe(
      `1 to 20 tags by ID or name for all repositories or filters. ${batchSize} Not used with assignments.`
    ),
  continuation: z
    .string()
    .min(1)
    .max(100)
    .optional()
    .describe(
      `Changes the next ${batchLimit} repositories of an earlier filters request, with the same tags. Take it from progress and send a new idempotencyKey for each batch. Do not repeat filters or tags.`
    ),
  dryRun: z
    .boolean()
    .optional()
    .describe(
      "Change nothing and return what would change, with a preview to apply within five minutes. A continuation needs at least five minutes left."
    ),
  previewId: z
    .string()
    .optional()
    .describe(
      "Applies exactly what a dryRun of this tool returned, or nothing if any of it would be different now. Send only this and an idempotencyKey."
    ),
});

const createMissingTags = z
  .boolean()
  .optional()
  .describe(
    "Create tags whose names do not exist yet, together with the assignments. Off by default, so a misspelled name is an error."
  );

const idempotencyKey = idempotencyKeySchema
  .optional()
  .describe(
    "Required unless dryRun is true. Retrieving a previous result requires its original repository permissions. A new unique value for each change, such as a UUID. Send the same value again only to retry the same request."
  );

function checkSelection(
  {
    assignments,
    repositories,
    filters,
    tags,
    continuation,
    dryRun,
    previewId,
    createMissingTags: createsTags,
  }: z.output<typeof selection> & { createMissingTags?: boolean },
  ctx: z.RefinementCtx
) {
  const selections = [assignments, repositories, filters, continuation].filter(
    Boolean
  );

  if (previewId !== undefined) {
    if (selections.length || tags || dryRun || createsTags !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["previewId"],
        message:
          "A preview already fixes what changes. Send only previewId and idempotencyKey.",
      });
    }
  } else if (selections.length !== 1) {
    ctx.addIssue({
      code: "custom",
      message:
        "Send exactly one of assignments, repositories, filters, continuation or previewId.",
    });
  } else if (continuation) {
    if (tags || createsTags !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["continuation"],
        message:
          "A continuation keeps the tags of its first batch. Leave out tags and createMissingTags.",
      });
    }
  } else if (assignments ? tags : !tags) {
    ctx.addIssue({
      code: "custom",
      path: ["tags"],
      message: assignments
        ? "Put the tags of each repository inside assignments."
        : "List the tags for these repositories.",
    });
  }
}

export const assignInputSchema = selection
  .extend({ createMissingTags, idempotencyKey })
  .superRefine(checkSelection);

export const unassignInputSchema = selection
  .extend({ idempotencyKey })
  .superRefine(checkSelection);

export type AssignmentsInput = z.output<typeof assignInputSchema>;

/**
 * Everything a request will do, settled before the write. Nothing is looked up
 * by name or filter after this.
 */
export interface AssignmentPlan {
  requiresPrivate: boolean;
  /** Each repository once, with the tags to add or remove. */
  targets: { starId: string; tagIds: string[] }[];
  /** Tags to create first. Targets already use their IDs. */
  newTags: UserTagSummary[];
  /** Only when the selection takes more than one batch. */
  batch?: SelectionBatch;
}

/** The inputs that have to keep their meaning when applying a preview. */
export interface ResolvedAssignmentPlan extends AssignmentPlan {
  revisions: Map<string, number>;
  /** The filters that selected the targets, if any did. */
  selection?: FilterSelection;
  /** Full names must still resolve to these IDs when applying a preview. */
  names: [string, string][];
}

/** What one selection will change, whatever happens to its filters later. */
export interface FrozenSelection {
  githubRepoIds: number[];
  tags: UserTagSummary[];
}

/** Where a batch stands in a selection that takes several. */
export interface SelectionBatch {
  continuationId: string;
  createdAt: Date;
  total: number;
  /** Repositories behind the agent before and after this batch. */
  from: number;
  to: number;
  /** Only in the first batch, which saves it. */
  selection?: FrozenSelection;
}

/**
 * Find the selected repositories, with the tags requested for each. Filters can
 * match more than one batch can hold.
 */
export async function selectRepositories(
  { assignments, repositories, filters, tags = [] }: AssignmentsInput,
  connection: AgentConnection
) {
  if (filters) {
    const resolved = await resolveFilters(filters, connection);

    const matches = await findMatches(
      agentAccess(connection),
      resolved.selection
    );

    return {
      filters: resolved,
      requiresPrivate:
        resolved.selection.isPrivate === true ||
        matches.some(({ visibility }) => visibility === "private"),
      selected: matches
        .slice(0, batchLimit)
        .map(({ starId }) => ({ starId, tags, fullName: undefined })),
      githubRepoIds: matches.map(({ githubRepoId }) => githubRepoId),
    };
  }

  const requested =
    assignments ??
    repositories?.map((repository) => ({ repository, tags })) ??
    [];

  const { starIds, includesPrivate } = await findRepositories(
    requested.map(({ repository }) => repository),
    connection
  );

  return {
    filters: undefined,
    requiresPrivate: includesPrivate,
    selected: requested.map((entry, index) => ({
      starId: starIds[index],
      fullName:
        "fullName" in entry.repository ? entry.repository.fullName : undefined,
      tags: entry.tags,
    })),
  };
}

/**
 * Turn a request into the exact repositories, links and new tags it means, or
 * refuse all of it. Writes nothing.
 */
export async function planAssignments(
  input: AssignmentsInput,
  connection: AgentConnection,
  {
    filters,
    selected,
    requiresPrivate,
    githubRepoIds = [],
  }: Awaited<ReturnType<typeof selectRepositories>>
): Promise<ResolvedAssignmentPlan> {
  const { tags, revisions, newTags } = await findOrPlanTags(
    input.tags ?? selected.flatMap((entry) => entry.tags),
    connection,
    input.createMissingTags ?? false
  );

  // Keep the earliest revision if the same tag also selects repositories.
  for (const { id, revision } of filters?.tags ?? []) {
    revisions.set(id, revision);
  }

  // A repository can be named twice, for example by ID and by name.
  const targets = new Map<string, Set<string>>();

  for (const entry of selected) {
    const tagIds = targets.get(entry.starId) ?? new Set();
    targets.set(entry.starId, tagIds);

    for (const reference of entry.tags) {
      const tag = tags.get(reference);

      if (!tag) {
        throw new Error("A requested tag was neither found nor planned.");
      }

      tagIds.add(tag.id);
    }
  }

  // The filter charge reserves at most one full batch. Check the actual
  // links after resolving equivalent spellings and duplicate references.
  if (
    [...targets.values()].reduce((sum, ids) => sum + ids.size, 0) > linkLimit
  ) {
    throw new ToolError(
      "invalid_input",
      `A batch can request at most ${linkLimit} tag assignments. Narrow the selection or send fewer tags.`
    );
  }

  return {
    requiresPrivate,
    targets: [...targets].map(([starId, tagIds]) => ({
      starId,
      tagIds: [...tagIds],
    })),
    // Without a match there is nothing to assign them to.
    newTags: targets.size ? newTags : [],
    ...(githubRepoIds.length > batchLimit && {
      batch: {
        continuationId: crypto.randomUUID(),
        createdAt: new Date(),
        total: githubRepoIds.length,
        from: 0,
        to: batchLimit,
        selection: {
          githubRepoIds,
          // Names that differ only in case share a tag.
          tags: [
            ...new Map([...tags.values()].map((tag) => [tag.id, tag])).values(),
          ],
        },
      },
    }),
    revisions,
    selection: filters?.selection,
    names: selected.flatMap<[string, string]>(({ starId, fullName }) =>
      fullName ? [[starId, fullName]] : []
    ),
  };
}
