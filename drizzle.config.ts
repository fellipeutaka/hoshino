import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

import { env } from "#/config/env.ts";

config({ path: [".env.local", ".env"] });

export default defineConfig({
  dbCredentials: {
    url: env.DATABASE_URL,
  },
  dialect: "postgresql",
  out: "./drizzle",
  schema: "./src/db/schema.ts",
});
