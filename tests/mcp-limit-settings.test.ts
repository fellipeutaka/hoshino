import { describe, expect, it } from "vitest";

import { agentLimitsSchema, writeLimitsSchema } from "#/config/mcp-limits.ts";

describe("MCP budget settings", () => {
  const reads = [
    { requests: 10, seconds: 60 },
    { rows: 200, seconds: 60 },
  ];

  const writes = [
    { unit: "requests", limit: 10, seconds: 60 },
    { unit: "links", limit: 200, seconds: 60 },
  ];

  it("allows different units in the same window and independent scopes", () => {
    const read = { user: reads, connection: reads };
    const write = { user: writes, connection: writes };

    expect(agentLimitsSchema.parse(read)).toStrictEqual(read);
    expect(writeLimitsSchema.parse(write)).toStrictEqual(write);
  });

  it.each(["user", "connection"])(
    "rejects duplicate counters for a %s",
    (scope) => {
      const repeated = (extra: (typeof reads)[number]) => ({
        user: reads,
        connection: reads,
        [scope]: [...reads, extra],
      });

      expect(() =>
        agentLimitsSchema.parse(repeated({ requests: 1, seconds: 60 }))
      ).toThrow(/only once/u);
      expect(() =>
        agentLimitsSchema.parse(repeated({ rows: 3, seconds: 60 }))
      ).toThrow(/only once/u);
      expect(() =>
        writeLimitsSchema.parse({
          user: writes,
          connection: writes,
          [scope]: [...writes, writes[0]],
        })
      ).toThrow(/only once/u);
    }
  );
});
