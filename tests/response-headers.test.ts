import { describe, expect, it } from "vitest";

import { applyResponseHeaders } from "#/server/response-headers.ts";

describe("Dynamic response headers", () => {
  it("enforces no-store even when a cache extension is named x-no-store", () => {
    const request = new Request("https://example.com/");

    const response = new Response(null, {
      headers: { "Cache-Control": "public, x-no-store" },
    });

    const result = applyResponseHeaders(request, response);

    expect(result.headers.get("Cache-Control")).toBe("private, no-store");
  });
});
