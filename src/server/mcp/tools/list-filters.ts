import { z } from "zod";

import { listFilterValues } from "#/server/stars/selection.ts";
import { databaseUserTagStore } from "#/server/tags/user-tag.ts";

import { agentAccess } from "../access.ts";
import { agentVisibilitySchema, attributeFilterSchema } from "../filters.ts";
import { tagSchema } from "../tags.ts";
import { defineTool } from "./define-tool.ts";

export const listFilters = defineTool({
  name: "list_filters",
  title: "List filter choices",
  description:
    "List the values that filters of search_stars can match in the user's starred library. Each field has the name of its filter. Covers only repositories this connection can read, except tags, which are the user's complete catalog.",
  annotations: { readOnlyHint: true },
  input: z.strictObject({}),
  output: z.object({
    ownerLogin: z.array(z.string()),
    languages: z.array(z.string()),
    visibility: z.array(agentVisibilitySchema),
    tags: z
      .array(tagSchema)
      .optional()
      .describe("Send IDs or names. Absent without the tags:read permission."),
    attributes: z
      .array(attributeFilterSchema)
      .describe("Names of filters that take true or false"),
  }),
  cost: () => ({ passes: 1, rows: 100 }),
  run: async (_input, connection) => {
    const { userId, permissions } = connection;

    const [{ owners, languages, visibility }, tags] = await Promise.all([
      listFilterValues(agentAccess(connection)),
      permissions.includes("tags:read")
        ? databaseUserTagStore.list(userId)
        : undefined,
    ]);

    const present = new Set(visibility);

    return {
      ownerLogin: owners,
      languages,
      visibility: agentVisibilitySchema.options.filter((option) =>
        present.has(option)
      ),
      tags,
      attributes: attributeFilterSchema.options,
    };
  },
});
