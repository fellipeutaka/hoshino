import { env } from "cloudflare:workers";
import { drizzle } from "drizzle-orm/d1";

import * as schema from "./schema.ts";

if (!env.DB) {
  throw new Error("Missing Worker D1 binding DB");
}

export const db = drizzle(env.DB, { schema });
