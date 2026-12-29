import { z } from "zod";

import { findStars } from "#/server/stars/library.ts";

import { agentAccess } from "../access.ts";
import {
  describeRepository,
  repositoryReferenceSchema,
  repositorySchema,
  responseModeSchema,
} from "../repositories.ts";
import { defineTool } from "./define-tool.ts";
import { ToolError } from "./tool-error.ts";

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
    const matches = await findStars(agentAccess(connection), repository);
    const [match] = matches;

    // The same answer whether the repository is missing or out of reach.
    if (!match) {
      throw new ToolError(
        "not_found",
        "No starred repository available to this connection matches. It may not be starred, may need a manual sync in Hoshino or may be outside the permissions the user granted."
      );
    }

    if (matches.length > 1) {
      throw new ToolError(
        "ambiguous_repository",
        "Several starred repositories have this name in the last sync. Call again with a githubRepoId from candidates.",
        {
          candidates: matches.map((candidate) =>
            describeRepository(candidate, "compact", connection)
          ),
        }
      );
    }

    return { repository: describeRepository(match, mode, connection) };
  },
});
