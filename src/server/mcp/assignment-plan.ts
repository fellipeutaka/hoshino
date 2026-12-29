import { z } from "zod";

import { findMatchIds } from "#/server/stars/search.ts";
import type { FilterSelection } from "#/server/stars/selection.ts";
import type { UserTagSummary } from "#/server/tags/user-tag.ts";

import { agentAccess } from "./access.ts";
import type { AgentConnection } from "./access.ts";
import { resolveFilters, writeFiltersSchema } from "./filters.ts";
import { findRepositories, repositoryReferenceSchema } from "./repositories.ts";
import { findOrPlanTags, tagReferenceSchema } from "./tags.ts";
import { ToolError } from "./tools/tool-error.ts";
import { idempotencyKeySchema } from "./writes.ts";

/** Repositories one request can change. Provisional until #121 measures it. */
export const batchLimit = 500;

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
      `Up to ${batchLimit} repositories, each with its own tags. Send either this, repositories or filters.`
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
      `Selects every match, as in search_stars, for the same tags. Needs at least one filter and at most ${batchLimit} matches. Matches are fixed before anything changes.`
    ),
  tags: tagsSchema
    .optional()
    .describe(
      "1 to 20 tags by ID or name for all repositories or filters. Not used with assignments."
    ),
  dryRun: z
    .boolean()
    .optional()
    .describe(
      "Change nothing and return what would change, with a preview to apply within five minutes"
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
    "Required unless dryRun is true. A new unique value for each change, such as a UUID. Send the same value again only to retry the same request."
  );

function checkSelection(
  {
    assignments,
    repositories,
    filters,
    tags,
    dryRun,
    previewId,
    createMissingTags: createsTags,
  }: z.output<typeof selection> & { createMissingTags?: boolean },
  ctx: z.RefinementCtx
) {
  const selections = [assignments, repositories, filters].filter(Boolean);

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
        "Send exactly one of assignments, repositories or filters, or a previewId.",
    });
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
  /** Each repository once, with the tags to add or remove. */
  targets: { starId: string; tagIds: string[] }[];
  /** Tags to create first. Targets already use their IDs. */
  newTags: UserTagSummary[];
}

/** The inputs that have to keep their meaning when applying a preview. */
export interface ResolvedAssignmentPlan extends AssignmentPlan {
  revisions: Map<string, number>;
  /** The filters that selected the targets, if any did. */
  selection?: FilterSelection;
  /** Full names must still resolve to these IDs when applying a preview. */
  names: [string, string][];
}

/** Find the selected repositories, with the tags requested for each. */
async function selectRepositories(
  { assignments, repositories, tags = [] }: AssignmentsInput,
  filters: FilterSelection | undefined,
  connection: AgentConnection
) {
  if (filters) {
    const matches = await findMatchIds(agentAccess(connection), filters);

    if (matches.length > batchLimit) {
      throw new ToolError(
        "too_many_repositories",
        `These filters match more than the ${batchLimit} repositories one call can change. Nothing changed. Narrow the filters, or read the IDs of all matches with search_stars first and send them as repositories in several calls.`,
        { total: matches.length, limit: batchLimit }
      );
    }

    return matches.map((starId) => ({ starId, tags, fullName: undefined }));
  }

  const requested =
    assignments ??
    repositories?.map((repository) => ({ repository, tags })) ??
    [];

  const starIds = await findRepositories(
    requested.map(({ repository }) => repository),
    connection
  );

  return requested.map((entry, index) => ({
    starId: starIds[index],
    fullName:
      "fullName" in entry.repository ? entry.repository.fullName : undefined,
    tags: entry.tags,
  }));
}

/**
 * Turn a request into the exact repositories, links and new tags it means, or
 * refuse all of it. Writes nothing.
 */
export async function planAssignments(
  input: AssignmentsInput,
  connection: AgentConnection
): Promise<ResolvedAssignmentPlan> {
  // First, so a repository out of reach gives one answer whichever tags exist.
  const filters =
    input.filters && (await resolveFilters(input.filters, connection));

  const selected = await selectRepositories(
    input,
    filters?.selection,
    connection
  );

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

  return {
    targets: [...targets].map(([starId, tagIds]) => ({
      starId,
      tagIds: [...tagIds],
    })),
    // Without a match there is nothing to assign them to.
    newTags: targets.size ? newTags : [],
    revisions,
    selection: filters?.selection,
    names: selected.flatMap<[string, string]>(({ starId, fullName }) =>
      fullName ? [[starId, fullName]] : []
    ),
  };
}
