import { defineConfig } from "drizzle-kit";

import { env } from "#/config/env.ts";

// drizzle-kit migrate needs a direct postgres:// URL.
// At runtime the app uses @neondatabase/serverless over the neon-proxy (HTTP),
// but drizzle-kit auto-picks that driver and then errors because the proxy
// doesn't speak WebSocket. DIRECT_DATABASE_URL bypasses the proxy for CLI use.
const migrationUrl = process.env.DIRECT_DATABASE_URL ?? env.DATABASE_URL;

export default defineConfig({
  dbCredentials: {
    url: migrationUrl,
  },
  dialect: "postgresql",
  out: "./drizzle",
  schema: "./src/db/schema.ts",
});
