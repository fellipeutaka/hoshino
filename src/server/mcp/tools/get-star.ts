import { z } from "zod";

import {
  describeRepository,
  findRepository,
  repositoryReferenceSchema,
  repositorySchema,
  responseModeSchema,
} from "../repositories.ts";
import { defineTool } from "./define-tool.ts";

export const getStar = defineTool({
  name: "get_star",
  title: "Get starred repository",
  description:
    "Look up one repository in the user's starred library by GitHub ID or exact owner/repository name. Reads the user's last manual sync and never contacts GitHub.",
  annotations: { readOnlyHint: true },
  input: z.strictObject({
    repository: repositoryReferenceSchema,
    mode: responseModeSchema.default("full"),
  }),
  output: z.object({ repository: repositorySchema }),
  run: async ({ repository, mode }, connection) => {
    const match = await findRepository(repository, connection);

    return { repository: describeRepository(match, mode, connection) };
  },
});
