import start from "@tanstack/react-start/server-entry";

import { env } from "#/config/env.ts";
import { preventHtmlTransformation } from "#/server/html.ts";
import { applyIndexingPolicy } from "#/server/indexing.ts";
import { legacyResponse } from "#/server/public-origin.ts";

export { AuthStorage } from "#/server/auth-storage.ts";

export default {
  async fetch(request: Request): Promise<Response> {
    const response =
      legacyResponse(request, env.BETTER_AUTH_URL) ??
      (await start.fetch(request));

    return applyIndexingPolicy(request, preventHtmlTransformation(response));
  },
};
