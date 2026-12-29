import { z } from "zod";

const seconds = z.int().positive().max(86_400);

const readBudget = z.union([
  z.strictObject({ requests: z.int().positive(), seconds }),
  z.strictObject({ rows: z.int().positive(), seconds }),
]);

/** Preserve the operator format and use the same units as write counters. */
export function normalizeReadBudget(entry: z.infer<typeof readBudget>) {
  return "rows" in entry
    ? { unit: "rows" as const, limit: entry.rows, seconds: entry.seconds }
    : {
        unit: "requests" as const,
        limit: entry.requests,
        seconds: entry.seconds,
      };
}

interface CounterWindow {
  unit: string;
  seconds: number;
}

/** Request counters predate the other units and have no unit prefix. */
export function counterWindow({ unit, seconds: duration }: CounterWindow) {
  return unit === "requests" ? String(duration) : `${unit}:${duration}`;
}

function uniqueWindows(entries: CounterWindow[]) {
  return new Set(entries.map(counterWindow)).size === entries.length;
}

const duplicateWindow = "Use each unit and window only once per scope.";

const budgets = z
  .array(readBudget)
  .nonempty()
  .refine(
    (entries) => uniqueWindows(entries.map(normalizeReadBudget)),
    duplicateWindow
  );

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

const writeBudgets = z
  .array(
    z.strictObject({
      unit: z.enum([
        "requests",
        "previews",
        "previewLinks",
        "confirmations",
        "bytes",
        "links",
        "newTags",
        "repositories",
      ]),
      limit: z.int().positive(),
      seconds,
    })
  )
  .nonempty()
  .refine(uniqueWindows, duplicateWindow);

export const writeLimitsSchema = z.strictObject({
  connection: writeBudgets,
  user: writeBudgets,
});

export type WriteLimits = z.infer<typeof writeLimitsSchema>;

export const defaultWriteLimits: WriteLimits = {
  connection: [
    { unit: "requests", limit: 60, seconds: 60 },
    { unit: "requests", limit: 120, seconds: 86_400 },
    { unit: "repositories", limit: 10_000, seconds: 86_400 },
    { unit: "confirmations", limit: 10, seconds: 900 },
    { unit: "confirmations", limit: 12, seconds: 86_400 },
    { unit: "bytes", limit: 524_288, seconds: 60 },
    { unit: "previews", limit: 10, seconds: 300 },
    { unit: "previewLinks", limit: 8000, seconds: 86_400 },
    { unit: "newTags", limit: 800, seconds: 86_400 },
    { unit: "links", limit: 8000, seconds: 86_400 },
  ],
  user: [
    { unit: "requests", limit: 90, seconds: 60 },
    { unit: "requests", limit: 180, seconds: 86_400 },
    { unit: "repositories", limit: 15_000, seconds: 86_400 },
    { unit: "confirmations", limit: 15, seconds: 900 },
    { unit: "confirmations", limit: 20, seconds: 86_400 },
    { unit: "bytes", limit: 786_432, seconds: 60 },
    { unit: "previews", limit: 15, seconds: 300 },
    { unit: "previewLinks", limit: 10_000, seconds: 86_400 },
    { unit: "newTags", limit: 1000, seconds: 86_400 },
    { unit: "links", limit: 10_000, seconds: 86_400 },
  ],
};
