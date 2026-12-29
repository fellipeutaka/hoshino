import { z } from "zod";

import { findStarIds, findStars } from "#/server/stars/library.ts";
import type {
  RepositoryReference,
  StarListItem,
} from "#/server/stars/library.ts";

import { agentAccess } from "./access.ts";
import type { AgentConnection } from "./access.ts";
import { tagSchema } from "./tags.ts";
import { ToolError } from "./tools/tool-error.ts";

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

/** The same answer whether the repository is missing or out of reach. */
export function repositoryNotFound(unknownRepositories?: (number | string)[]) {
  return new ToolError(
    "not_found",
    "No starred repository available to this connection matches. It may not be starred, may need a manual sync in Hoshino or may be outside the permissions the user granted.",
    { unknownRepositories }
  );
}

function ambiguousRepository(
  matches: StarListItem[],
  connection: AgentConnection
) {
  return new ToolError(
    "ambiguous_repository",
    "Several starred repositories have this name in the last sync. Call again with a githubRepoId from candidates.",
    {
      candidates: matches.map((candidate) =>
        describeRepository(candidate, "compact", connection)
      ),
    }
  );
}

/** Find the one repository this connection can read behind a reference. */
export async function findRepository(
  reference: RepositoryReference,
  connection: AgentConnection
) {
  const matches = await findStars(agentAccess(connection), reference);
  const [match] = matches;

  if (!match) {
    throw repositoryNotFound();
  }

  if (matches.length > 1) {
    throw ambiguousRepository(matches, connection);
  }

  return match;
}

/**
 * Find the internal ID behind each reference, in the same order, or refuse all
 * of them. Reads the library once, however many there are.
 */
export async function findRepositories(
  references: RepositoryReference[],
  connection: AgentConnection
) {
  const { found, includesPrivate } = await findStarIds(
    agentAccess(connection),
    references
  );

  const unknown = references.filter((_, index) => !found[index].length);

  if (unknown.length) {
    throw repositoryNotFound([
      ...new Set(
        unknown.map((reference) =>
          "fullName" in reference ? reference.fullName : reference.githubRepoId
        )
      ),
    ]);
  }

  const ambiguous = found.findIndex((matches) => matches.length > 1);

  if (ambiguous !== -1) {
    throw ambiguousRepository(
      await findStars(agentAccess(connection), references[ambiguous]),
      connection
    );
  }

  return { starIds: found.map(([starId]) => starId), includesPrivate };
}
