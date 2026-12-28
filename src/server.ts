import start from "@tanstack/react-start/server-entry";

import { env } from "#/config/env.ts";
import { legacyResponse } from "#/server/public-origin.ts";

export { AuthStorage } from "#/server/auth-storage.ts";

export default {
  fetch(request: Request): Response | Promise<Response> {
    return legacyResponse(request, env.BETTER_AUTH_URL) ?? start.fetch(request);
  },
};
