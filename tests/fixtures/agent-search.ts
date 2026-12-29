import assert from "node:assert/strict";

import type { Miniflare } from "miniflare";
import { z } from "zod";

import { callTool } from "./mcp-client.ts";
import type { JsonObject } from "./mcp-client.ts";

const pageSchema = z.strictObject({
  repositories: z.array(z.looseObject({ githubRepoId: z.number() })),
  total: z.number(),
  hasMore: z.boolean(),
  nextCursor: z.string().nullable(),
});

/** Search as an agent and return one page. */
export async function search(
  app: Miniflare,
  token: string,
  args: JsonObject = {}
) {
  const { isError, body } = await callTool(app, token, "search_stars", args);
  assert.equal(isError, false, JSON.stringify(body));

  return pageSchema.parse(body);
}

const errorSchema = z.strictObject({
  error: z.strictObject({
    code: z.string(),
    message: z.string(),
    unknownTags: z.array(z.string()).optional(),
  }),
});

/** Search with arguments the agent has to correct. */
export async function searchError(
  app: Miniflare,
  token: string,
  args: JsonObject
) {
  const { isError, body } = await callTool(app, token, "search_stars", args);
  assert.equal(isError, true, JSON.stringify(body));

  return errorSchema.parse(body).error;
}

export const idsOf = ({
  repositories,
}: {
  repositories: { githubRepoId: number }[];
}) => repositories.map(({ githubRepoId }) => githubRepoId);
