import { readRequestBody } from "@modelcontextprotocol/server";
import { env, exports } from "cloudflare:workers";
import { z } from "zod";

import type { AgentConnection } from "./access.ts";
import type { AssignmentsInput } from "./assignment-plan.ts";
import {
  assignInputSchema,
  batchLimit,
  linkLimit,
  unassignInputSchema,
} from "./assignment-plan.ts";
import { batchTagLimit } from "./tags.ts";
import { toolArguments } from "./tools/define-tool.ts";
import { tools } from "./tools/index.ts";

const json = z.string().transform((text, ctx) => {
  try {
    const value: unknown = JSON.parse(text);

    return value;
  } catch {
    ctx.addIssue({ code: "custom", message: "Expected JSON" });

    return z.NEVER;
  }
});

const messageSchema = z.object({ id: z.union([z.string(), z.number()]) });

const callSchema = z.object({
  method: z.literal("tools/call"),
  params: z.object({
    name: z.string(),
    arguments: toolArguments.default({}),
  }),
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
    bytes: body.tooLarge ? 0 : new TextEncoder().encode(body.text).byteLength,
  };
}

type Call = z.infer<typeof callSchema>["params"];

// Refusals reveal what each call costs. Always charge the measured reference
// library, even if a sync contains thousands of hidden repositories.
const referenceSize = 5000;

function rowsRead(
  call: Call | undefined,
  tool: (typeof tools)[number] | undefined,
  connection: AgentConnection
) {
  if (!call || !tool) {
    return 0;
  }

  const { passes, rows } = tool.costOf(call.arguments, connection);

  return passes * referenceSize + rows;
}

// Hard bounds apply even when operators raise the window budgets. An oversized
// call cannot succeed after a wait, so return 413 instead of a retry deadline.
const maxWriteBytes = 128 * 1024;

// No catalog lookup before admission. An applied preview could create
// the maximum, whereas a continuation only uses already resolved tags.
function possibleNewTags(input: AssignmentsInput) {
  if (input.previewId !== undefined) {
    return batchTagLimit;
  }

  if (!input.createMissingTags) {
    return 0;
  }

  const references =
    input.tags ?? input.assignments?.flatMap(({ tags }) => tags);

  return Math.min(new Set(references).size, batchTagLimit);
}

function writeCost({ name, arguments: args }: Call, bytes: number) {
  const cost = {
    requests: 1,
    bytes,
    previews: 0,
    newTags: Number(name === "create_tag"),
    previewLinks: 0,
    confirmations: Number(name === "rename_tag" || name === "delete_tag"),
    repositories: 0,
    links: 0,
  };

  if (name !== "assign_tags" && name !== "unassign_tags") {
    return cost;
  }

  const schema =
    name === "assign_tags" ? assignInputSchema : unassignInputSchema;

  const input = schema.safeParse(args).data;

  if (!input) {
    return cost;
  }

  // Never vary the charge with the contents of a filter result.
  cost.repositories =
    input.assignments?.length ?? input.repositories?.length ?? batchLimit;

  // A continuation or a preview ID hides the tag count. Reserve the largest
  // possible batch even on a retry, without consulting saved state first.
  const requested =
    input.assignments?.reduce((sum, entry) => sum + entry.tags.length, 0) ??
    (input.tags ? cost.repositories * input.tags.length : linkLimit);

  // A filter may match fewer repositories or reuse equivalent names. The
  // resolved plan checks the actual bound before a preview or edit.
  const links = input.filters ? Math.min(requested, linkLimit) : requested;

  if (input.dryRun) {
    cost.previews = 1;
    cost.previewLinks = links;
  } else {
    cost.links = links;
    cost.newTags = name === "assign_tags" ? possibleNewTags(input) : 0;
  }

  return cost;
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
  connection: AgentConnection,
  call: Call | undefined,
  bytes: number
) {
  const { userId, connectionId } = connection;
  const tool = tools.find(({ name }) => name === call?.name);

  const write =
    call && tool?.writes && connection.permissions.includes("tags:write");

  if (write && bytes > maxWriteBytes) {
    return { tooLarge: "bytes", limit: maxWriteBytes };
  }

  const writes = write ? writeCost(call, bytes) : undefined;

  if (writes && writes.links + writes.previewLinks > linkLimit) {
    return { tooLarge: "links", limit: linkLimit };
  }

  const kind = writes ? "write" : "read";
  const rows = writes ? 0 : rowsRead(call, tool, connection);

  const budgets = (["connection", "user"] as const).flatMap((scope) => {
    const counters = writes
      ? env.HOSHINO_MCP_WRITE_LIMITS[scope].map(({ unit, limit, seconds }) => ({
          unit,
          limit,
          seconds,
          amount: writes[unit],
        }))
      : env.HOSHINO_MCP_READ_LIMITS[scope].map((budget) =>
          "rows" in budget
            ? {
                unit: "rows",
                limit: budget.rows,
                seconds: budget.seconds,
                amount: Math.min(rows, budget.rows),
              }
            : {
                unit: "requests",
                limit: budget.requests,
                seconds: budget.seconds,
                amount: 1,
              }
        );

    const budgetsForScope = [];

    for (const counter of counters) {
      if (!counter.amount) {
        continue;
      }

      const name = [
        kind,
        scope,
        ...(scope === "connection" ? [connectionId] : []),
        ...(counter.unit === "requests" ? [] : [counter.unit]),
        counter.seconds,
      ].join(":");

      budgetsForScope.push({ ...counter, scope, name });
    }

    return budgetsForScope;
  });

  const oversized = budgets.find(({ amount, limit }) => amount > limit);

  if (oversized) {
    return { tooLarge: oversized.unit, limit: oversized.limit };
  }

  if (!budgets.length) {
    return null;
  }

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

  return spent && { ...spent, kind };
}

/** Answer a request that must not run, or return null to let it through. */
export async function limitResponse(
  request: Request,
  connection: AgentConnection
) {
  const { id, call, isBatch, bytes } = await inspectMessage(request);

  const spent = await spend(connection, call, bytes);

  if (spent && "tooLarge" in spent) {
    console.info({
      event: "mcp_request",
      budget: "write",
      outcome: "oversized",
      unit: spent.tooLarge,
    });

    return refusal(id, 413, {
      code: -32_602,
      message: `One write can use at most ${spent.limit} ${spent.tooLarge}. Send a smaller request. Filters reserve 500 repositories.`,
    });
  }

  if (spent) {
    const { retryAt, retryAfterSeconds } = spent;

    return refusal(
      id,
      429,
      {
        code: -32_000,
        message: `Hoshino ${spent.kind} limit reached. Wait ${retryAfterSeconds} seconds, until ${retryAt}, before retrying this request.`,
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
