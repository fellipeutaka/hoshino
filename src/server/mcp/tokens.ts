import { env } from "#/config/env.ts";

/** The canonical MCP endpoint and the audience of every agent token. */
export const mcpResource = new URL("/mcp", env.BETTER_AUTH_URL);

export const accessTokenPrefix = "hoshino_at_";
export const refreshTokenPrefix = "hoshino_rt_";

/** D1 only ever holds this digest, never a token a client could present. */
export async function hashToken(token: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(token)
  );

  return Buffer.from(digest).toString("base64url");
}
