import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { TestContext } from "node:test";

import { ORPCError, safe } from "@orpc/client";
import type { Miniflare } from "miniflare";
import { z } from "zod";

import { startLibraryWorker } from "./agent-library.ts";
import { signIn } from "./app-session.ts";
import type { GithubStar } from "./app-worker.ts";
import { callTool, canonical, sessionOf } from "./mcp-client.ts";

export const manage = "stars:read tags:read tags:write";

export const createdSchema = z.strictObject({
  tag: z.strictObject({ id: z.string(), name: z.string() }),
  operationId: z.string(),
});

export const errorSchema = z.strictObject({
  error: z.looseObject({ code: z.string(), message: z.string() }),
});

/** Ask for a tag with a new key unless the test retries an earlier one. */
export async function requestTag(
  app: Miniflare,
  token: string,
  name: string,
  idempotencyKey: string = randomUUID()
) {
  return await callTool(app, token, "create_tag", { name, idempotencyKey });
}

export async function createTag(...request: Parameters<typeof requestTag>) {
  const { isError, body } = await requestTag(...request);
  assert.equal(isError, false, JSON.stringify(body));

  return createdSchema.parse(body);
}

export async function createTagError(
  ...request: Parameters<typeof requestTag>
) {
  const { isError, body } = await requestTag(...request);
  assert.equal(isError, true, JSON.stringify(body));

  return errorSchema.parse(body).error;
}

/** Open Connected apps as an account, in a session of its own. */
export async function openActivity(app: Miniflare, code?: string) {
  const { cookie, rpc } = await signIn(app, canonical, code);
  const sessionId = await sessionOf(app, cookie);
  assert.ok(sessionId);

  return {
    cookie,
    sessionId,
    rpc,
    changes: async () => {
      const { changes } = await rpc.connections.activity({ sessionId });

      return changes;
    },
    countChanges: async () => {
      const { changes } = await rpc.connections.activity({ sessionId });

      return changes.length;
    },
    undo: async (changeId: string) =>
      await rpc.connections.undo({ sessionId, changeId }),
  };
}

export async function errorStatus(call: Promise<unknown>) {
  const { error } = await safe(call);
  assert.ok(error instanceof ORPCError, "Expected the call to fail");

  return error.status;
}

/**
 * Start a Worker with writes on, sign in to a library and open its activity in
 * another session.
 */
export async function startTagWorker(t: TestContext, ...stars: GithubStar[]) {
  const { app, alice, bob } = await startLibraryWorker(t, { writes: true });
  const { connect, rpc, star } = await alice(...stars);

  return { app, bob, connect, rpc, star, page: await openActivity(app) };
}
