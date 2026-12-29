import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { Miniflare } from "miniflare";
import { z } from "zod";

import { errorSchema } from "./agent-tags.ts";
import type { startTagWorker } from "./agent-tags.ts";
import { callTool } from "./mcp-client.ts";
import type { JsonObject } from "./mcp-client.ts";

const resultSchema = z.strictObject({
  matched: z.int(),
  changed: z.int(),
  unchanged: z.int(),
  createdTags: z.array(z.strictObject({ id: z.string(), name: z.string() })),
  operationId: z.string().nullable(),
  // Only for a selection that takes several batches.
  progress: z
    .strictObject({
      total: z.int(),
      completed: z.int(),
      remaining: z.int(),
      continuation: z.string().nullable(),
      expiresAt: z.iso.datetime(),
    })
    .optional(),
});

const previewSchema = resultSchema.extend({
  createdTags: z.tuple([]),
  operationId: z.null(),
  preview: z.strictObject({
    id: z.string(),
    expiresAt: z.iso.datetime(),
    newTags: z.array(z.string()),
  }),
});

export type AssignmentTool = "assign_tags" | "unassign_tags";

/** Change a selection of repositories, with a new key unless the test retries. */
export async function requestBatch(
  app: Miniflare,
  token: string,
  tool: AssignmentTool,
  selection: JsonObject,
  idempotencyKey: string = randomUUID()
) {
  return await callTool(app, token, tool, { ...selection, idempotencyKey });
}

export async function changeBatch(...request: Parameters<typeof requestBatch>) {
  const { isError, body } = await requestBatch(...request);
  assert.equal(isError, false, JSON.stringify(body));

  return resultSchema.parse(body);
}

export async function changeBatchError(
  ...request: Parameters<typeof requestBatch>
) {
  const { isError, body } = await requestBatch(...request);
  assert.equal(isError, true, JSON.stringify(body));

  return errorSchema.parse(body).error;
}

/** The identifier for the next batch of a selection that is not finished. */
export function continuationOf({
  progress,
}: Awaited<ReturnType<typeof changeBatch>>) {
  assert.ok(progress?.continuation, "Expected more batches");

  return progress.continuation;
}

/** Ask what a batch would change, without changing it. */
export async function previewBatch(
  app: Miniflare,
  token: string,
  tool: AssignmentTool,
  selection: JsonObject
) {
  const { isError, body } = await callTool(app, token, tool, {
    ...selection,
    dryRun: true,
  });

  assert.equal(isError, false, JSON.stringify(body));

  return previewSchema.parse(body);
}

/** Change the tags of one repository, with a new key unless the test retries. */
export async function requestAssignment(
  app: Miniflare,
  token: string,
  tool: AssignmentTool,
  repository: number | string,
  tags: string[],
  idempotencyKey: string = randomUUID()
) {
  return await requestBatch(
    app,
    token,
    tool,
    { assignments: [{ repository, tags }] },
    idempotencyKey
  );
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

/** Every repository in the web library with the names of its tags. */
export async function taggedLibrary(
  rpc: Awaited<ReturnType<typeof startTagWorker>>["rpc"]
) {
  const { items, total } = await rpc.stars.list({});

  for (let page = 2; items.length < total; page += 1) {
    // oxlint-disable-next-line no-await-in-loop
    const next = await rpc.stars.list({ page });
    assert.ok(next.items.length, "Expected another page of the library");
    items.push(...next.items);
  }

  return Object.fromEntries(
    items.map(({ fullName, tags }) => [
      fullName,
      tags.map(({ name }) => name).toSorted(),
    ])
  );
}
