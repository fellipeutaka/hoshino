import start from "@tanstack/react-start/server-entry";

import { env } from "#/config/env.ts";
import { legacyResponse } from "#/server/public-origin.ts";
import { applyResponseHeaders } from "#/server/response-headers.ts";

export { AuthStorage } from "#/server/auth-storage.ts";

export default {
  async fetch(request: Request): Promise<Response> {
    const response =
      legacyResponse(request, env.BETTER_AUTH_URL) ??
      (await start.fetch(request));

    return applyResponseHeaders(request, response);
  },
};
