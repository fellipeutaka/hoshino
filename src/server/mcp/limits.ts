import { readRequestBody } from "@modelcontextprotocol/server";
import { env, exports } from "cloudflare:workers";
import { z } from "zod";

import type { AgentLimits } from "#/config/mcp-limits.ts";

import type { AgentConnection } from "./access.ts";

const json = z.string().transform((text, ctx) => {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    ctx.addIssue({ code: "custom", message: "Expected JSON" });

    return z.NEVER;
  }
});

const messageSchema = z.object({ id: z.union([z.string(), z.number()]) });

/**
 * Read what an answer needs to know about the message. The transport still
 * reads the original and explains anything wrong with it.
 */
async function inspectMessage(request: Request) {
  const copy = new Request(request.url, {
    method: "POST",
    body: request.clone().body,
  });

  const body = await readRequestBody(copy);
  const message = json.safeParse(body.tooLarge ? "" : body.text).data;

  return {
    id: messageSchema.safeParse(message).data?.id ?? null,
    isBatch: Array.isArray(message),
  };
}

/**
 * Refuse a request in a form both people and clients can act on. Clients show
 * the model this message, so it says how long to wait.
 */
function refusal(
  id: string | number | null,
  status: number,
  error: { code: number; message: string; data?: object },
  headers?: HeadersInit
) {
  return Response.json({ jsonrpc: "2.0", id, error }, { status, headers });
}

/**
 * Count a request against the budgets of its connection and its user. Each
 * kind of work has its own budgets, so spending one leaves the others alone.
 * Returns what ran out, or null after counting the request.
 */
async function spend(
  { userId, connectionId }: AgentConnection,
  kind: "read",
  limits: AgentLimits
) {
  const budgets = (["connection", "user"] as const).flatMap((scope) =>
    limits[scope].map(({ requests, seconds }) => ({
      name: [
        kind,
        scope,
        ...(scope === "connection" ? [connectionId] : []),
        seconds,
      ].join(":"),
      limit: requests,
      seconds,
      scope,
    }))
  );

  const storage = exports.AuthStorage.getByName(`agent-usage:${userId}`);
  const spent = await storage.spend("usage", budgets);
  const reached = budgets.find(({ name }) => name === spent?.name);

  // Aggregate counts only. Nothing here may identify a user or a library.
  console.info({
    event: "mcp_request",
    budget: kind,
    outcome: reached ? "throttled" : "accepted",
    ...(reached && { scope: reached.scope, seconds: reached.seconds }),
  });

  return spent;
}

/** Answer a request that must not run, or return null to let it through. */
export async function limitResponse(
  request: Request,
  connection: AgentConnection
) {
  const [{ id, isBatch }, spent] = await Promise.all([
    inspectMessage(request),
    spend(connection, "read", env.HOSHINO_MCP_READ_LIMITS),
  ]);

  if (spent) {
    const { retryAt, retryAfterSeconds } = spent;

    return refusal(
      id,
      429,
      {
        code: -32_000,
        message: `Hoshino read limit reached. Wait ${retryAfterSeconds} seconds, until ${retryAt}, before calling any Hoshino tool again.`,
        data: { retryAt, retryAfterSeconds },
      },
      { "Retry-After": String(retryAfterSeconds) }
    );
  }

  // Older protocol revisions allow batches. Up to 100 calls would count as one.
  if (isBatch) {
    return refusal(id, 400, {
      code: -32_600,
      message: "Send one message per request. Batches are not supported.",
    });
  }

  return null;
}
