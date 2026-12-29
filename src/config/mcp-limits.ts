import { z } from "zod";

const seconds = z.int().positive().max(86_400);

const budgets = z
  .array(
    z.union([
      z.strictObject({ requests: z.int().positive(), seconds }),
      z.strictObject({ rows: z.int().positive(), seconds }),
    ])
  )
  .nonempty();

/**
 * What one connection may use, and what all of a user's connections share.
 * `rows` limits what tool calls may read from D1.
 */
export const agentLimitsSchema = z.strictObject({
  connection: budgets,
  user: budgets,
});

export type AgentLimits = z.infer<typeof agentLimitsSchema>;

/** Measured in docs/mcp-limits.md. */
export const defaultReadLimits: AgentLimits = {
  connection: [
    { requests: 60, seconds: 60 },
    { requests: 500, seconds: 86_400 },
    { rows: 500_000, seconds: 86_400 },
  ],
  user: [
    { requests: 120, seconds: 60 },
    { requests: 1000, seconds: 86_400 },
    { rows: 1_000_000, seconds: 86_400 },
  ],
};
