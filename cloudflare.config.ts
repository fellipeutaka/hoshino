import { bindings, defineConfig, exports } from "cf/config";

import * as entrypoint from "./src/server.ts" with { type: "cf-worker" };

export default defineConfig({
  accountId: "c8bc185d03fc34fdfa7b7f7635e800f7",
  worker: {
    name: "hoshino",
    compatibilityDate: "2025-09-02",
    compatibilityFlags: ["nodejs_compat"],
    entrypoint,
    exports: {
      AuthStorage: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      DATABASE_URL: bindings.secret(),
      BETTER_AUTH_URL: bindings.secret(),
      BETTER_AUTH_SECRET: bindings.secret(),
      GITHUB_CLIENT_ID: bindings.secret(),
      GITHUB_CLIENT_SECRET: bindings.secret(),
      AUTH_STORAGE: bindings.durableObject({
        worker: "hoshino",
        exportName: "AuthStorage",
      }),
    },
  },
});
