import { bindings, defineConfig, exports } from "cf/config";

import * as entrypoint from "./src/server.ts" with { type: "cf-worker" };
import * as maintenance from "./src/server/maintenance.ts" with { type: "cf-worker" };

const maintenanceMode = process.env.HOSHINO_MAINTENANCE === "1";

export default defineConfig({
  accountId: "c8bc185d03fc34fdfa7b7f7635e800f7",
  worker: {
    name: "hoshino",
    compatibilityDate: "2025-09-02",
    compatibilityFlags: ["nodejs_compat", "enable_ctx_exports"],
    entrypoint: maintenanceMode ? maintenance : entrypoint,
    exports: {
      AuthStorage: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      DATABASE_URL: bindings.secret(),
      BETTER_AUTH_URL: bindings.secret(),
      BETTER_AUTH_SECRET: bindings.secret(),
      GITHUB_CLIENT_ID: !maintenanceMode && bindings.secret(),
      GITHUB_CLIENT_SECRET: !maintenanceMode && bindings.secret(),
    },
  },
});
