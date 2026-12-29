import { bindings, defineConfig, exports, triggers } from "cf/config";
import { z } from "zod";

import { localDatabaseId } from "./src/config/local-d1.ts";
import {
  agentLimitsSchema,
  defaultReadLimits,
  defaultWriteLimits,
  writeLimitsSchema,
} from "./src/config/mcp-limits.ts";
import * as entrypoint from "./src/server.ts" with { type: "cf-worker" };
import * as maintenance from "./src/server/maintenance.ts" with { type: "cf-worker" };

const syncCooldownSeconds = z.coerce
  .number()
  .int()
  .min(1)
  .max(86_400)
  .default(60)
  .parse(process.env.HOSHINO_SYNC_COOLDOWN_SECONDS);

const readLimits = agentLimitsSchema.parse(
  process.env.HOSHINO_MCP_READ_LIMITS
    ? JSON.parse(process.env.HOSHINO_MCP_READ_LIMITS)
    : defaultReadLimits
);

const writeLimits = writeLimitsSchema.parse(
  process.env.HOSHINO_MCP_WRITE_LIMITS
    ? JSON.parse(process.env.HOSHINO_MCP_WRITE_LIMITS)
    : defaultWriteLimits
);

// What production lets agents do. A name of its own keeps a development shell
// from releasing anything. Writes require an explicit opt-in.
const agentRelease = z
  .enum(["off", "read", "write"])
  .default("off")
  .parse(process.env.HOSHINO_MCP_RELEASE);

const maintenanceMode = process.env.HOSHINO_MAINTENANCE === "1";

export default defineConfig(({ mode }) => ({
  accountId: "c8bc185d03fc34fdfa7b7f7635e800f7",
  worker: {
    name: "hoshino",
    ...(mode === "production" &&
      process.env.HOSHINO_CUSTOM_DOMAIN === "1" && {
        domains: ["hoshino.fellipeutaka.com"],
        workersDev: true,
        previewUrls: false,
        // Keep the app and APIs behind the origin guard even if assets collide.
        assets: { runWorkerFirst: ["/", "/api", "/api/*"] },
      }),
    compatibilityDate: "2025-09-02",
    compatibilityFlags: [
      "nodejs_compat",
      "enable_ctx_exports",
      "unhandled_rejection_after_microtask_checkpoint",
    ],
    entrypoint: maintenanceMode ? maintenance : entrypoint,
    // Retention continues through either MCP rollback, including without traffic.
    triggers: maintenanceMode
      ? []
      : [triggers.scheduled({ schedule: "17 * * * *" })],
    exports: {
      AuthStorage: exports.durableObject({ storage: "sqlite" }),
    },
    env: {
      DB:
        !maintenanceMode &&
        bindings.d1({
          id:
            mode === "production"
              ? (process.env.HOSHINO_D1_ID ?? localDatabaseId)
              : localDatabaseId,
        }),
      MANUAL_SYNC_COOLDOWN_SECONDS: bindings.json(syncCooldownSeconds),
      // Release checks: docs/mcp-release.md.
      HOSHINO_MCP:
        (mode === "production"
          ? agentRelease !== "off"
          : process.env.HOSHINO_MCP === "1") && bindings.text("1"),
      HOSHINO_MCP_WRITES:
        (mode === "production"
          ? agentRelease === "write"
          : process.env.HOSHINO_MCP_WRITES === "1") && bindings.text("1"),
      HOSHINO_MCP_WRITE_LIMITS: bindings.json(writeLimits),
      HOSHINO_MCP_READ_LIMITS: bindings.json(readLimits),
      BETTER_AUTH_URL: bindings.secret(),
      BETTER_AUTH_SECRET: bindings.secret(),
      GITHUB_CLIENT_ID: !maintenanceMode && bindings.secret(),
      GITHUB_CLIENT_SECRET: !maintenanceMode && bindings.secret(),
    },
  },
}));
