import { readFile } from "node:fs/promises";
import { parseEnv } from "node:util";

import { build } from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { z } from "zod";

const smoke = process.argv.includes("--smoke");

const settings = z
  .object({
    PILOT_MODE: z.enum(["oauth", "app"]),
    PILOT_CLIENT_ID: z.string().regex(/^[a-zA-Z0-9_-]+$/u),
    PILOT_CLIENT_SECRET: z.string().min(1),
    PILOT_KEY: z.string().regex(/^[a-f0-9]{64}$/iu),
    PILOT_DEVELOPMENT_ONLY: z.literal("yes"),
  })
  .safeParse(
    smoke
      ? {
          PILOT_MODE: "oauth",
          PILOT_CLIENT_ID: "synthetic",
          PILOT_CLIENT_SECRET: "synthetic",
          PILOT_KEY: "01".repeat(32),
          PILOT_DEVELOPMENT_ONLY: "yes",
        }
      : parseEnv(await readFile("pilot/.dev.vars", "utf-8").catch(() => ""))
  );

if (!settings.success) {
  throw new Error(
    "Set development credentials in pilot/.dev.vars as described in pilot/README.md."
  );
}

const { outputFiles } = await build({
  entryPoints: ["src/server/pilot/index.ts"],
  bundle: true,
  format: "esm",
  write: false,
  platform: "browser",
});

const ui = await build({
  entryPoints: ["pilot/ui.ts"],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "pilot",
  footer: { js: "pilot.mountPilot();" },
});

const html = await readFile("pilot/index.html", "utf-8");

const runtime = new Miniflare({
  ...convertV4MiniflareOptions({
    host: "127.0.0.1",
    port: smoke ? 0 : 8749,
    modules: true,
    compatibilityDate: "2025-09-02",
    script: outputFiles[0].text,
    bindings: {
      ...settings.data,
      PILOT_HTML: html.replace("/* PILOT_UI */", () => ui.outputFiles[0].text),
    },
    d1Databases: ["PILOT_DB"],
  }),
  logRequests: false,
  cf: false,
  telemetry: { enabled: false },
  enableDevRegistry: false,
});

const db = await runtime.getD1Database("PILOT_DB");
const sql = await readFile("pilot/schema.sql", "utf-8");

await db.batch(
  sql
    .split(";")
    .filter((query) => query.trim())
    .map((query) => db.prepare(query))
);

if (smoke) {
  try {
    const origin = "http://127.0.0.1:8749";
    const page = await runtime.dispatchFetch(origin);
    const markup = await page.text();

    const login = await runtime.dispatchFetch(`${origin}/login`, {
      method: "POST",
      headers: { origin },
      redirect: "manual",
    });

    if (
      !page.ok ||
      !markup.includes("pilot.mountPilot();") ||
      login.status !== 303
    ) {
      throw new Error("Pilot smoke check failed.");
    }
  } finally {
    await runtime.dispose();
  }
} else {
  process.stdout.write("Hoshino development pilot at http://127.0.0.1:8749\n");
}
