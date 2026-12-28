import start from "@tanstack/react-start/server-entry";

import { env } from "#/config/env.ts";
import { applyIndexingPolicy } from "#/server/indexing.ts";
import { legacyResponse } from "#/server/public-origin.ts";

export { AuthStorage } from "#/server/auth-storage.ts";

export default {
  async fetch(request: Request): Promise<Response> {
    const response =
      legacyResponse(request, env.BETTER_AUTH_URL) ??
      (await start.fetch(request));

    // Keep edge-injected scripts out of every HTML document, including errors.
    if (response.headers.get("content-type")?.startsWith("text/html")) {
      const page = new Response(response.body, response);
      page.headers.append("Cache-Control", "no-transform");

      return applyIndexingPolicy(request, page);
    }

    return applyIndexingPolicy(request, response);
  },
};
