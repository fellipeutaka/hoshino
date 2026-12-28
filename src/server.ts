import start from "@tanstack/react-start/server-entry";

import { env } from "#/config/env.ts";
import { legacyResponse } from "#/server/public-origin.ts";

export { AuthStorage } from "#/server/auth-storage.ts";

export default {
  async fetch(request: Request): Promise<Response> {
    const response =
      legacyResponse(request, env.BETTER_AUTH_URL) ??
      (await start.fetch(request));

    const { pathname } = new URL(request.url);

    if (pathname !== "/api" && !pathname.startsWith("/api/")) {
      return response;
    }

    const apiResponse = new Response(response.body, response);
    apiResponse.headers.set("X-Robots-Tag", "noindex");

    return apiResponse;
  },
};
