import { z } from "zod";

import { summarizeLibrary } from "#/server/stars/summary.ts";

import { agentAccess } from "../access.ts";
import { tagSchema } from "../tags.ts";
import { defineTool } from "./define-tool.ts";

const topCount = 10;
const timeSchema = z.iso.datetime().nullable();
const countSchema = z.int().describe("Number of repositories");

export const getLibrarySummary = defineTool({
  name: "get_library_summary",
  title: "Summarize library",
  description:
    "Count the user's starred repositories by primary language, visibility and owner, and tell when the library last synced. Covers every repository this connection can read, however many pages a search would take. Reads the user's last manual sync and never contacts GitHub.",
  annotations: { readOnlyHint: true },
  input: z.strictObject({}),
  output: z.object({
    total: countSchema,
    visibility: z.object({
      public: countSchema,
      private: countSchema
        .optional()
        .describe("Absent without the stars:read:private permission"),
    }),
    languages: z
      .array(
        z.object({
          language: z
            .string()
            .nullable()
            .describe("Null counts repositories without a primary language"),
          count: countSchema,
        })
      )
      .describe("Every primary language, most frequent first"),
    topOwners: z
      .array(z.object({ ownerLogin: z.string(), count: countSchema }))
      .describe(`Up to ${topCount} owners, most frequent first`),
    topTags: z
      .array(tagSchema.extend({ count: countSchema }))
      .optional()
      .describe(
        `Up to ${topCount} tags, most used first, without tags on none of these repositories. Absent without the tags:read permission.`
      ),
    untagged: countSchema
      .optional()
      .describe(
        "Repositories without any tag. Absent without the tags:read permission."
      ),
    lastSyncStatus: z
      .enum(["complete", "partial", "never"])
      .describe(
        "Outcome of the user's last successful manual sync. partial: some facts were missing, so repositories the user has unstarred may remain. never: no sync is recorded, so do not read a total of 0 as an empty library. With repositories, they come from before Hoshino recorded syncs. After a sync, a total of 0 means none this connection can read."
      ),
    lastSyncedAt: timeSchema.describe(
      "When the last complete or partial sync finished. Failed attempts change nothing."
    ),
    lastCompleteSyncAt: timeSchema.describe(
      "When the last complete sync finished, even if a later one was partial"
    ),
  }),
  // Allow three assignments per repository, plus the catalog and sync outcome.
  cost: (_input, { permissions }) => ({
    passes: permissions.includes("tags:read") ? 4 : 1,
    rows: permissions.includes("tags:read") ? 100 : 0,
  }),
  run: async (_input, connection) => {
    const { permissions } = connection;

    const { total, visibility, languages, owners, tagging, outcome } =
      await summarizeLibrary(agentAccess(connection), {
        tags: permissions.includes("tags:read"),
      });

    const countOf = (value: "public" | "private") =>
      visibility.find((entry) => entry.visibility === value)?.count ?? 0;

    return {
      total,
      visibility: {
        public: countOf("public"),
        ...(permissions.includes("stars:read:private") && {
          private: countOf("private"),
        }),
      },
      languages,
      topOwners: owners.slice(0, topCount),
      topTags: tagging?.tags.slice(0, topCount),
      untagged: tagging?.untagged,
      lastSyncStatus: outcome.lastSyncStatus,
      lastSyncedAt: outcome.lastSyncedAt?.toISOString() ?? null,
      lastCompleteSyncAt: outcome.lastCompleteSyncAt?.toISOString() ?? null,
    };
  },
});
