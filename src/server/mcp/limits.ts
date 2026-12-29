import { readRequestBody } from "@modelcontextprotocol/server";
import { env, exports } from "cloudflare:workers";
import { z } from "zod";

import type { AgentLimits } from "#/config/mcp-limits.ts";

import type { AgentConnection, librarySchema } from "./access.ts";
import { tools } from "./tools/index.ts";

const json = z.string().transform((text, ctx) => {
  try {
    return z.json().parse(JSON.parse(text));
  } catch {
    ctx.addIssue({ code: "custom", message: "Expected JSON" });

    return z.NEVER;
  }
});

const messageSchema = z.object({ id: z.union([z.string(), z.number()]) });

const callSchema = z.object({
  method: z.literal("tools/call"),
  params: z.object({ name: z.string(), arguments: z.json().default({}) }),
});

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
    call: callSchema.safeParse(message).data?.params,
    isBatch: Array.isArray(message),
  };
}

type Call = z.infer<typeof callSchema>["params"];

type Library = z.infer<typeof librarySchema>;

/** Assumed for a library that has not synced since Hoshino counts it. */
const unknownRepositoryCount = 5000;

/**
 * The most D1 rows a call may read, known before it runs. An agent can work out
 * this number from its refusals, so steps of 1,000 keep it from counting
 * repositories it cannot read.
 */
function rowsRead(
  call: Call | undefined,
  connection: AgentConnection,
  { repositoryCount }: Library
) {
  const tool = tools.find(({ name }) => name === call?.name);

  if (!call || !tool) {
    return 0;
  }

  const { passes, rows } = tool.costOf(call.arguments, connection);
  const size = repositoryCount ?? unknownRepositoryCount;

  return passes * Math.max(1, Math.ceil(size / 1000)) * 1000 + rows;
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
  limits: AgentLimits,
  rows: number
) {
  const budgets = (["connection", "user"] as const).flatMap((scope) =>
    limits[scope].map((budget) => {
      const unit = "rows" in budget ? "rows" : "requests";
      const limit = "rows" in budget ? budget.rows : budget.requests;

      return {
        name: [
          kind,
          scope,
          ...(scope === "connection" ? [connectionId] : []),
          ...(unit === "rows" ? [unit] : []),
          budget.seconds,
        ].join(":"),
        limit,
        // A call larger than the whole budget must still be possible once.
        amount: unit === "rows" ? Math.min(rows, limit) : 1,
        seconds: budget.seconds,
        scope,
        unit,
      };
    })
  );

  const storage = exports.AuthStorage.getByName(`agent-usage:${userId}`);
  const spent = await storage.spend("usage", budgets);
  const reached = budgets.find(({ name }) => name === spent?.name);

  // Aggregate counts only. Nothing here may identify a user or a library.
  console.info({
    event: "mcp_request",
    budget: kind,
    outcome: reached ? "throttled" : "accepted",
    ...(reached && {
      scope: reached.scope,
      unit: reached.unit,
      seconds: reached.seconds,
    }),
  });

  return spent;
}

/** Answer a request that must not run, or return null to let it through. */
export async function limitResponse(
  request: Request,
  connection: AgentConnection,
  library: Library
) {
  const { id, call, isBatch } = await inspectMessage(request);

  const spent = await spend(
    connection,
    "read",
    env.HOSHINO_MCP_READ_LIMITS,
    rowsRead(call, connection, library)
  );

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
