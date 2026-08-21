import { describe, expect, it } from "vitest";

import { sync as syncStarredRepos } from "#/server/router/stars.ts";
import { starsListInputSchema } from "@/features/stars/schemas.ts";

describe("Vitest server harness", () => {
  it("loads aliased server modules without external services", () => {
    expect(syncStarredRepos).toBeDefined();
    expect(starsListInputSchema.parse({ search: "  stars  " })).toStrictEqual({
      search: "stars",
    });
    expect(globalThis.window).toBeTypeOf("undefined");
  });
});
