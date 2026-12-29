import { and, eq, is, SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";

import { failedConstraint } from "#/db/failed-constraint.ts";
import { db } from "#/db/index.ts";
import { agentWriteReceipt } from "#/db/schema.ts";

import { liveConnection, privateAccessNow } from "./access.ts";
import type { AgentConnection } from "./access.ts";
import { expired, retained } from "./retention.ts";
import { hashToken } from "./tokens.ts";
import { permissionRequired, ToolError } from "./tools/tool-error.ts";

export const idempotencyKeySchema = z
  .string()
  .min(1)
  .max(100)
  .describe(
    "A new unique value for each change, such as a UUID. Send the same value again only to retry the same request."
  );

function receiptOf({ connectionId }: AgentConnection, idempotencyKey: string) {
  return and(
    eq(agentWriteReceipt.connectionId, connectionId),
    eq(agentWriteReceipt.idempotencyKey, idempotencyKey)
  );
}

const nullConnection =
  "NOT NULL constraint failed: agent_write_receipt.connection_id";

const nullResult = "NOT NULL constraint failed: agent_write_receipt.result";

/** What to commit for one request. */
interface Write<Result> {
  /**
   * What the agent gets back. Use SQL that selects a JSON object for facts only
   * the batch knows, such as how much changed. It runs after the statements.
   */
  result: Result | SQL;
  /** Must hold when the batch runs. Otherwise it throws StaleTargetsError. */
  guard?: SQL;
  requiresPrivate?: boolean;
  statements: BatchItem<"sqlite">[];
}

/** A target stopped being available after the request had looked it up. */
export class StaleTargetsError extends Error {
  constructor() {
    super("A target of this change is no longer available.");
    this.name = "StaleTargetsError";
  }
}

/**
 * Commit an agent's change at most once. The statements and the receipt that
 * a retry gets back share one D1 batch, so either all of them exist or none.
 * Two copies of a request that arrive together compete for the same receipt.
 *
 * Look up names and targets in `prepare`. A retry never gets there, so it still
 * returns the first result after a target was renamed, hidden or deleted.
 */
export async function writeOnce<Output extends z.ZodObject>(
  connection: AgentConnection,
  request: {
    tool: string;
    /** Everything the agent asked for. Reusing the key for less is an error. */
    input: { idempotencyKey: string };
    output: Output;
  },
  prepare: () => Write<z.output<Output>> | Promise<Write<z.output<Output>>>
): Promise<z.output<Output>> {
  const { idempotencyKey, ...intent } = request.input;
  const intentHash = await hashToken(JSON.stringify([request.tool, intent]));
  const sameKey = receiptOf(connection, idempotencyKey);

  async function earlierResult() {
    const [receipt] = await db
      .select({
        allowed:
          sql`not ${agentWriteReceipt.requiresPrivate} or ${privateAccessNow(connection)}`.mapWith(
            Boolean
          ),
        intentHash: agentWriteReceipt.intentHash,
        result: agentWriteReceipt.result,
      })
      .from(agentWriteReceipt)
      .where(and(sameKey, retained(agentWriteReceipt.createdAt)));

    if (receipt && !receipt.allowed) {
      throw permissionRequired("stars:read:private");
    }

    if (receipt && receipt.intentHash !== intentHash) {
      throw new ToolError(
        "idempotency_key_reused",
        "This idempotencyKey already belongs to a different change. Use a new one."
      );
    }

    return receipt && request.output.parse(JSON.parse(receipt.result));
  }

  const earlier = await earlierResult();

  if (earlier) {
    return earlier;
  }

  try {
    const {
      result,
      guard,
      statements,
      requiresPrivate = false,
    } = await prepare();

    const measured = is(result, SQL);
    const stored = measured ? "{}" : JSON.stringify(result);

    await db.batch([
      db
        .delete(agentWriteReceipt)
        .where(and(sameKey, expired(agentWriteReceipt.createdAt))),
      // First, so a copy of this request fails here and not on its own effects.
      // Without a live connection or valid targets, null aborts the batch.
      db.insert(agentWriteReceipt).values({
        connectionId: sql`${liveConnection(connection, "tags:write")}`,
        idempotencyKey,
        intentHash,
        requiresPrivate,
        result: guard ? sql`case when ${guard} then ${stored} end` : stored,
        createdAt: new Date(),
      }),
      ...statements,
      ...(measured
        ? [db.update(agentWriteReceipt).set({ result }).where(sameKey)]
        : []),
    ]);

    if (!measured) {
      return result;
    }

    const committed = await earlierResult();

    if (!committed) {
      throw new Error("The committed result could not be read.");
    }

    return committed;
  } catch (error) {
    // Another copy may have committed first, or D1's answer may have been lost.
    const committed = await earlierResult();

    if (committed) {
      return committed;
    }

    if (!(error instanceof Error)) {
      throw error;
    }

    if (failedConstraint(error, nullConnection)) {
      throw permissionRequired("tags:write");
    }

    if (failedConstraint(error, nullResult)) {
      throw new StaleTargetsError();
    }

    throw error;
  }
}
