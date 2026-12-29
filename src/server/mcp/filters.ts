import { z } from "zod";

import { filterSelectionSchema } from "#/server/stars/selection.ts";
import type { FilterSelection } from "#/server/stars/selection.ts";

import type { AgentConnection } from "./access.ts";
import { ToolError } from "./tools/tool-error.ts";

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
 * Turn it into the shared selection with `toFilterSelection`.
 */
export const agentFiltersSchema = z
  .strictObject(
    {
      search: search.describe(
        "Text in the repository name or description, ignoring case"
      ),
      ownerLogin: ownerLogin.describe(
        "Exact owner or organization, as returned by list_filters"
      ),
      languages: languages.describe(
        "Primary languages, as returned by list_filters. Matches any of them."
      ),
      visibility: agentVisibilitySchema.optional(),
      ...attributes.shape,
    },
    {
      error: ({ code, keys }) =>
        code === "unrecognized_keys" && keys?.some((key) => /tag/iu.test(key))
          ? "Filtering by tag is not available yet. Remove the tag filters."
          : undefined,
    }
  )
  .describe(
    "Combined with AND. For the is... attributes, true requires and false excludes a match, and unknown values match neither."
  );

/** Check an agent's filters against its permissions and share them with the web. */
export function toFilterSelection(
  { visibility, ...filters }: z.infer<typeof agentFiltersSchema>,
  { permissions }: AgentConnection
): FilterSelection {
  if (visibility === "private" && !permissions.includes("stars:read:private")) {
    throw new ToolError(
      "permission_required",
      "This connection cannot read private repositories. The user can grant stars:read:private by connecting this agent to Hoshino again."
    );
  }

  return {
    ...filters,
    // No agent reads unknown visibility, so requiring one value is enough.
    ...(visibility === "public" && { isPublic: true }),
    ...(visibility === "private" && { isPrivate: true }),
  };
}
