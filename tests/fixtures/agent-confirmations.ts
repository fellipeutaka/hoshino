import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

import type { Miniflare } from "miniflare";
import { z } from "zod";

import { errorSchema } from "./agent-tags.ts";
import type { openActivity } from "./agent-tags.ts";
import { callTool, canonical } from "./mcp-client.ts";

const requestSchema = z.strictObject({
  status: z.literal("pending_confirmation"),
  confirmationId: z.string(),
  url: z.url(),
  expiresAt: z.iso.datetime(),
});

const statusSchema = z.strictObject({
  status: z.enum(["pending_confirmation", "approved", "declined", "expired"]),
  confirmationId: z.string(),
  expiresAt: z.iso.datetime(),
  operationId: z.string().optional(),
});

/** Ask to rename a tag, with a new key unless the test retries a request. */
export async function sendRename(
  app: Miniflare,
  token: string,
  tag: string,
  name: string,
  idempotencyKey: string = randomUUID()
) {
  return await callTool(app, token, "rename_tag", {
    tag,
    name,
    idempotencyKey,
  });
}

/** Ask to delete a tag, with a new key unless the test retries a request. */
export async function sendDeletion(
  app: Miniflare,
  token: string,
  tag: string,
  idempotencyKey: string = randomUUID()
) {
  return await callTool(app, token, "delete_tag", { tag, idempotencyKey });
}

function pendingRequest({
  isError,
  body,
}: Awaited<ReturnType<typeof callTool>>) {
  assert.equal(isError, false, JSON.stringify(body));
  const pending = requestSchema.parse(body);

  assert.equal(
    pending.url,
    `${canonical}/settings/confirmations/${pending.confirmationId}`
  );

  return pending;
}

export async function requestRename(...request: Parameters<typeof sendRename>) {
  return pendingRequest(await sendRename(...request));
}

export async function requestDeletion(
  ...request: Parameters<typeof sendDeletion>
) {
  return pendingRequest(await sendDeletion(...request));
}

export async function deletionError(
  ...request: Parameters<typeof sendDeletion>
) {
  const { isError, body } = await sendDeletion(...request);
  assert.equal(isError, true, JSON.stringify(body));

  return errorSchema.parse(body).error;
}

export async function renameError(...request: Parameters<typeof sendRename>) {
  const { isError, body } = await sendRename(...request);
  assert.equal(isError, true, JSON.stringify(body));

  return errorSchema.parse(body).error;
}

export async function sendStatus(
  app: Miniflare,
  token: string,
  confirmationId: string
) {
  return await callTool(app, token, "get_confirmation_status", {
    confirmationId,
  });
}

/** What the agent learns about its request. */
export async function statusOf(...request: Parameters<typeof sendStatus>) {
  const { isError, body } = await sendStatus(...request);
  assert.equal(isError, false, JSON.stringify(body));

  return statusSchema.parse(body);
}

/** Act on pending requests as the owner of an open page. */
export function confirmationsOf({
  rpc,
  sessionId,
}: Pick<Awaited<ReturnType<typeof openActivity>>, "rpc" | "sessionId">) {
  return {
    open: async (confirmationId: string) =>
      await rpc.confirmations.get({ sessionId, confirmationId }),
    approve: async (confirmationId: string) =>
      await rpc.confirmations.approve({ sessionId, confirmationId }),
    decline: async (confirmationId: string) =>
      await rpc.confirmations.decline({ sessionId, confirmationId }),
  };
}
