import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { Miniflare } from "miniflare";
import { z } from "zod";

import { errorSchema } from "./agent-tags.ts";
import type { startTagWorker } from "./agent-tags.ts";
import { callTool } from "./mcp-client.ts";

const resultSchema = z.strictObject({
  matched: z.int(),
  changed: z.int(),
  unchanged: z.int(),
  operationId: z.string().nullable(),
});

export type AssignmentTool = "assign_tags" | "unassign_tags";

/** Change the tags of one repository, with a new key unless the test retries. */
export async function requestAssignment(
  app: Miniflare,
  token: string,
  tool: AssignmentTool,
  repository: number | string,
  tags: string[],
  idempotencyKey: string = randomUUID()
) {
  return await callTool(app, token, tool, {
    assignments: [{ repository, tags }],
    idempotencyKey,
  });
}

export async function changeTags(
  ...request: Parameters<typeof requestAssignment>
) {
  const { isError, body } = await requestAssignment(...request);
  assert.equal(isError, false, JSON.stringify(body));

  return resultSchema.parse(body);
}

/** Change tags where every repository has to change, and return the change. */
export async function applyTags(
  ...request: Parameters<typeof requestAssignment>
) {
  const { changed, operationId } = await changeTags(...request);
  assert.equal(changed, 1);
  assert.ok(operationId);

  return operationId;
}

export async function changeTagsError(
  ...request: Parameters<typeof requestAssignment>
) {
  const { isError, body } = await requestAssignment(...request);
  assert.equal(isError, true, JSON.stringify(body));

  return errorSchema.parse(body).error;
}

/** The tags the web library shows on a repository. */
export async function tagsOn(
  rpc: Awaited<ReturnType<typeof startTagWorker>>["rpc"],
  githubRepoId: number
) {
  const { items } = await rpc.stars.list({});
  const item = items.find((star) => star.githubRepoId === githubRepoId);
  assert.ok(item, `Expected repository ${githubRepoId} in the library`);

  return item.tags.map(({ name }) => name).toSorted();
}
