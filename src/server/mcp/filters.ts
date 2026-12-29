import { z } from "zod";

import { filterSelectionSchema } from "#/server/stars/selection.ts";
import type { FilterSelection } from "#/server/stars/selection.ts";

import type { AgentConnection } from "./access.ts";
import { findTags, tagReferenceSchema } from "./tags.ts";
import { permissionRequired } from "./tools/tool-error.ts";

const { search, ownerLogin, languages } = filterSelectionSchema.shape;

/** Attributes an agent can require with true or exclude with false. */
const attributes = filterSelectionSchema.pick({
  isFork: true,
  isSource: true,
  isTemplate: true,
  isArchived: true,
  isMirror: true,
  isSponsorable: true,
});

export const attributeFilterSchema = attributes.keyof();

/** Visibility an agent can ever read, in the order it is listed. */
export const agentVisibilitySchema = z.enum(["public", "private"]);

/**
 * The filter selection an agent sends, for any tool that selects repositories.
 * Turn it into the shared selection with `resolveFilters`.
 */
export const agentFiltersSchema = z
  .strictObject({
    search: search.describe(
      "Text in the repository name or description, ignoring case"
    ),
    ownerLogin: ownerLogin.describe(
      "Exact owner or organization, as returned by list_filters"
    ),
    languages: languages.describe(
      "Primary languages, as returned by list_filters. Matches any of them."
    ),
    tags: z
      .array(tagReferenceSchema)
      .min(1, "List at least one tag, or set untagged to true")
      .optional()
      .describe("Matches any of these tags. Needs tags:read."),
    // Rejecting false keeps an agent from reading it as "only tagged".
    untagged: z
      .literal(true)
      .optional()
      .describe(
        "Matches repositories without tags. Together with tags, a repository needs to match only one of the two. Needs tags:read."
      ),
    visibility: agentVisibilitySchema.optional(),
    ...attributes.shape,
  })
  .describe(
    "Combined with AND, except tags and untagged. For the is... attributes, true requires and false excludes a match, and unknown values match neither."
  );

/**
 * Filters that select what a write changes. Blank ones are inactive, so a slip
 * would select more than the agent meant, up to the whole library.
 */
export const writeFiltersSchema = agentFiltersSchema.refine(
  (filters) => {
    const values = Object.values(filters);

    const isBlank = (value: (typeof values)[number]) =>
      value === "" || (Array.isArray(value) && value.length === 0);

    return values.length > 0 && !values.some(isBlank);
  },
  {
    error:
      "Use at least one filter and leave none blank. To change every public repository, set visibility to public.",
  }
);

/**
 * Check an agent's filters against its permissions and catalog and share them
 * with the web.
 */
export async function resolveFilters(
  {
    visibility,
    tags,
    untagged,
    ...filters
  }: z.infer<typeof agentFiltersSchema>,
  connection: AgentConnection
) {
  const { permissions } = connection;

  if (visibility === "private" && !permissions.includes("stars:read:private")) {
    throw permissionRequired("stars:read:private");
  }

  if ((tags || untagged) && !permissions.includes("tags:read")) {
    throw permissionRequired("tags:read");
  }

  const found = tags && (await findTags(tags, connection));

  const selection: FilterSelection = {
    ...filters,
    tagIds: found?.map(({ id }) => id),
    includeUntagged: untagged,
    // No agent reads unknown visibility, so requiring one value is enough.
    ...(visibility === "public" && { isPublic: true }),
    ...(visibility === "private" && { isPrivate: true }),
  };

  return { selection, tags: found ?? [] };
}
