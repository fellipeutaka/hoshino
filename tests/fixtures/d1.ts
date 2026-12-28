import { applyD1Migrations, reset } from "cloudflare:test";
import type { D1Migration } from "cloudflare:test";
import { inject } from "vitest";

import { db } from "#/db/index.ts";

declare module "vitest" {
  interface ProvidedContext {
    migrations: D1Migration[];
  }
}

export async function resetDatabase() {
  await reset();
  await applyD1Migrations(db.$client, inject("migrations"));
}
