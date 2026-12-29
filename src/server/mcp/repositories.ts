import { z } from "zod";

import type { StarListItem } from "#/server/stars/library.ts";

import type { AgentConnection } from "./access.ts";
import { tagSchema } from "./tags.ts";

const githubRepoIdSchema = z.int().positive();

/** One repository by GitHub ID, also when sent as text, or by full name. */
export const repositoryReferenceSchema = z
  .union(
    [
      githubRepoIdSchema.transform((githubRepoId) => ({ githubRepoId })),
      z
        .string()
        .regex(/^\d+$/u)
        .transform(Number)
        .pipe(githubRepoIdSchema)
        .transform((githubRepoId) => ({ githubRepoId })),
      z
        .string()
        .regex(/^[^\s/]+\/[^\s/]+$/u)
        .transform((fullName) => ({ fullName })),
    ],
    { error: "Use a GitHub repository ID or an exact owner/repository name." }
  )
  .describe("GitHub repository ID or exact owner/repository name");

export const responseModeSchema = z
  .enum(["compact", "full", "ids"])
  .describe(
    "compact: ID, full name, description, language, stars and permitted tags. full: all stored metadata. ids: GitHub repository IDs only."
  );

export type ResponseMode = z.infer<typeof responseModeSchema>;

const compact = z.object({
  githubRepoId: z.int(),
  fullName: z.string(),
  description: z.string().nullable(),
  language: z
    .string()
    .nullable()
    .describe("Primary language, or null when GitHub reports none"),
  stargazersCount: z.int(),
  tags: z
    .array(tagSchema)
    .optional()
    .describe("Current tags. Absent without the tags:read permission."),
});

const full = compact.extend({
  name: z.string(),
  ownerLogin: z.string(),
  htmlUrl: z.string(),
  // Access never covers anything else, so another value is a bug to stop here.
  visibility: z.enum(["public", "private"]),
  isFork: z.boolean(),
  isTemplate: z.boolean().nullable().describe("Null when unknown"),
  isArchived: z.boolean(),
  isMirror: z.boolean().nullable().describe("Null when unknown"),
  isSponsorable: z.boolean().nullable().describe("Null when unknown"),
  githubCreatedAt: z.iso.datetime().nullable().describe("Null when unknown"),
  starredAt: z.iso.datetime(),
  syncedAt: z.iso
    .datetime()
    .describe(
      "When the user's manual sync last saw these facts. GitHub may have changed since."
    ),
});

const ids = compact.pick({ githubRepoId: true });

const modes = { compact, full, ids };

/** A repository in any response mode. */
export const repositorySchema = z.union([full, compact, ids]);

/**
 * Turn a stored repository into what this connection may read. The schemas
 * list every returned field, so internal IDs and new columns stay private.
 */
export function describeRepository(
  { tags, githubCreatedAt, starredAt, syncedAt, ...star }: StarListItem,
  mode: ResponseMode,
  { permissions }: AgentConnection
) {
  return modes[mode].parse({
    ...star,
    githubCreatedAt: githubCreatedAt?.toISOString() ?? null,
    starredAt: starredAt.toISOString(),
    syncedAt: syncedAt.toISOString(),
    ...(permissions.includes("tags:read") && { tags }),
  });
}
