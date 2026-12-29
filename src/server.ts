import start from "@tanstack/react-start/server-entry";

import { env } from "#/config/env.ts";
import { preventHtmlTransformation } from "#/server/html.ts";
import { legacyResponse } from "#/server/public-origin.ts";
import { applyResponseHeaders } from "#/server/response-headers.ts";

export { AuthStorage } from "#/server/auth-storage.ts";

export default {
  async scheduled() {
    const { cleanUpAgentData } = await import("#/server/mcp/connections.ts");
    await cleanUpAgentData();
  },
  async fetch(request: Request): Promise<Response> {
    const legacy = legacyResponse(request, env.BETTER_AUTH_URL);

    if (legacy) {
      return applyResponseHeaders(request, legacy);
    }

    // D1 is unavailable during Cloudflare deployment validation. Load the
    // modules that initialize Drizzle only inside a Worker handler.
    const { agentAccessResponse } = await import("#/server/mcp/index.ts");

    const response =
      (await agentAccessResponse(request)) ?? (await start.fetch(request));

    return preventHtmlTransformation(applyResponseHeaders(request, response));
  },
};
