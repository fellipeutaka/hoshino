import { z } from "zod";

import { listFilterValues } from "#/server/stars/selection.ts";

import { agentAccess } from "../access.ts";
import { agentVisibilitySchema, attributeFilterSchema } from "../filters.ts";
import { defineTool } from "./define-tool.ts";

export const listFilters = defineTool({
  name: "list_filters",
  title: "List filter choices",
  description:
    "List the values that filters of search_stars can match in the user's starred library. Each field has the name of its filter. Covers only repositories this connection can read.",
  annotations: { readOnlyHint: true },
  input: z.strictObject({}),
  output: z.object({
    ownerLogin: z.array(z.string()),
    languages: z.array(z.string()),
    visibility: z.array(agentVisibilitySchema),
    attributes: z
      .array(attributeFilterSchema)
      .describe("Names of filters that take true or false"),
  }),
  run: async (_input, connection) => {
    const { owners, languages, visibility } = await listFilterValues(
      agentAccess(connection)
    );

    const present = new Set(visibility);

    return {
      ownerLogin: owners,
      languages,
      visibility: agentVisibilitySchema.options.filter((option) =>
        present.has(option)
      ),
      attributes: attributeFilterSchema.options,
    };
  },
});
