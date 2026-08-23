import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";

import { isUniqueConstraintViolation } from "#/server/tags/user-tag.ts";

describe("user tag database errors", () => {
  it("recognizes a Drizzle-wrapped unique violation", () => {
    const postgresError = Object.assign(new Error("duplicate key"), {
      code: "23505",
    });
    const drizzleError = new DrizzleQueryError(
      "insert user tag",
      [],
      postgresError
    );

    expect(isUniqueConstraintViolation(drizzleError)).toBeTruthy();
  });
});
