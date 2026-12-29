import { z } from "zod";

import { databaseUserTagStore } from "#/server/tags/user-tag.ts";

import { tagSchema } from "../tags.ts";
import { defineTool } from "./define-tool.ts";

export const listTags = defineTool({
  name: "list_tags",
  title: "List tags",
  description:
    "List every tag in the user's catalog with its ID and name. Includes tags without a repository this connection can read, and never says which those are.",
  annotations: { readOnlyHint: true },
  permission: "tags:read",
  input: z.strictObject({}),
  output: z.object({ tags: z.array(tagSchema) }),
  run: async (_input, { userId }) => ({
    tags: await databaseUserTagStore.list(userId),
  }),
});
