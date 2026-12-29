import { and, eq, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { z } from "zod";

import { failedConstraint } from "#/db/failed-constraint.ts";
import { db } from "#/db/index.ts";
import { agentWriteReceipt, oauthConsent } from "#/db/schema.ts";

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

/** Whether the user's latest approval of a connection lets it change tags. */
export const mayChangeTags = sql`exists (select 1 from json_each(${oauthConsent.scopes}) where value = 'tags:write')`;

/**
 * The connection, if it can still change tags when the batch runs. Otherwise
 * null, which the receipt does not accept, so the whole batch fails.
 */
function writableConnection({ connectionId, userId }: AgentConnection) {
  return sql`${db
    .select({ id: oauthConsent.id })
    .from(oauthConsent)
    .where(
      and(
        eq(oauthConsent.id, connectionId),
        eq(oauthConsent.userId, userId),
        mayChangeTags
      )
    )}`;
}

interface Write<Output extends z.ZodObject> {
  result: z.output<Output>;
  statements: BatchItem<"sqlite">[];
}

/**
 * Commit an agent's change at most once. The statements and the receipt that
 * a retry gets back share one D1 batch, so either all of them exist or none.
 * Two copies of a request that arrive together compete for the same receipt.
 *
 * `prepare` can look at the library first. A retry never calls it, so it still
 * gets its result after the names it used have changed.
 */
export async function writeOnce<Output extends z.ZodObject>(
  connection: AgentConnection,
  request: {
    tool: string;
    /** Everything the agent asked for. Reusing the key for less is an error. */
    input: { idempotencyKey: string };
    output: Output;
  },
  prepare: () => Write<Output> | Promise<Write<Output>>
): Promise<z.output<Output>> {
  const { idempotencyKey, ...intent } = request.input;
  const intentHash = await hashToken(JSON.stringify([request.tool, intent]));
  const sameKey = receiptOf(connection, idempotencyKey);

  async function earlierResult() {
    const [receipt] = await db
      .select({
        intentHash: agentWriteReceipt.intentHash,
        result: agentWriteReceipt.result,
      })
      .from(agentWriteReceipt)
      .where(and(sameKey, retained(agentWriteReceipt.createdAt)));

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

  const { result, statements } = await prepare();

  try {
    await db.batch([
      db
        .delete(agentWriteReceipt)
        .where(and(sameKey, expired(agentWriteReceipt.createdAt))),
      // First, so a copy of this request fails here and not on its own effects.
      db.insert(agentWriteReceipt).values({
        connectionId: writableConnection(connection),
        idempotencyKey,
        intentHash,
        result: JSON.stringify(result),
        createdAt: new Date(),
      }),
      ...statements,
    ]);

    return result;
  } catch (error) {
    // Another copy may have committed first, or D1's answer may have been lost.
    const committed = await earlierResult();

    if (committed) {
      return committed;
    }

    if (
      error instanceof Error &&
      failedConstraint(
        error,
        "NOT NULL constraint failed: agent_write_receipt.connection_id"
      )
    ) {
      throw permissionRequired("tags:write");
    }

    throw error;
  }
}
