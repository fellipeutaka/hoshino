import start from "@tanstack/react-start/server-entry";

import { env } from "#/config/env.ts";
import { preventHtmlTransformation } from "#/server/html.ts";
import { cleanUpAgentData } from "#/server/mcp/connections.ts";
import { agentAccessResponse } from "#/server/mcp/index.ts";
import { legacyResponse } from "#/server/public-origin.ts";
import { applyResponseHeaders } from "#/server/response-headers.ts";

export { AuthStorage } from "#/server/auth-storage.ts";

export default {
  async scheduled() {
    await cleanUpAgentData();
  },
  async fetch(request: Request): Promise<Response> {
    const response =
      legacyResponse(request, env.BETTER_AUTH_URL) ??
      (await agentAccessResponse(request)) ??
      (await start.fetch(request));

    return preventHtmlTransformation(applyResponseHeaders(request, response));
  },
};
