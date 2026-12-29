import { createIsomorphicFn } from "@tanstack/react-start";

import { env } from "#/config/env.ts";

/** The server decides. A page it already rendered stays available. */
export const agentAccessEnabled = createIsomorphicFn()
  .server(() => env.HOSHINO_MCP === "1")
  .client(() => true);
