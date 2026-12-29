import { env } from "#/config/env.ts";

import { authorizationResponse } from "./authorization-server.ts";
import { scheduleCleanup } from "./connections.ts";
import { mcpResponse } from "./endpoint.ts";
import { requestedScopes } from "./scopes.ts";
import { mcpResource } from "./tokens.ts";

const metadataPaths = new Set([
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server/api/auth",
]);

const oauthPrefix = "/api/auth/oauth2/";

// Better Auth also exposes client and consent management, introspection and
// logout. Agents and the approval page need only these.
const oauthEndpoints = new Set([
  "authorize",
  "consent",
  "register",
  "revoke",
  "token",
]);

function authorizeRequest(request: Request) {
  const url = new URL(request.url);
  const { searchParams } = url;

  // Always ask. A stored grant must not silently approve another program that
  // presents the same public client ID.
  searchParams.set("prompt", "consent");
  // The page already shows who is signed in and cannot satisfy a session age.
  searchParams.delete("max_age");

  searchParams.set("scope", requestedScopes(searchParams.get("scope")));

  // Clients that omit it would get access they cannot use.
  if (!searchParams.has("resource")) {
    searchParams.set("resource", mcpResource.href);
  }

  return new Request(url, request);
}

/** Answer agent requests, or return null for the web app to handle. */
export async function agentAccessResponse(request: Request) {
  const { pathname } = new URL(request.url);

  if (env.HOSHINO_MCP !== "1") {
    // The page router would answer 406, which reads like a protocol error.
    return pathname === mcpResource.pathname
      ? new Response(null, { status: 404 })
      : null;
  }

  if (pathname === mcpResource.pathname) {
    return await mcpResponse(request);
  }

  if (metadataPaths.has(pathname)) {
    return await authorizationResponse(request);
  }

  if (!pathname.startsWith(oauthPrefix)) {
    return null;
  }

  const endpoint = pathname.slice(oauthPrefix.length);

  if (!oauthEndpoints.has(endpoint)) {
    return null;
  }

  if (endpoint === "authorize") {
    return request.method === "GET"
      ? await authorizationResponse(authorizeRequest(request))
      : new Response(null, { status: 405, headers: { Allow: "GET" } });
  }

  const response = await authorizationResponse(request);

  if (endpoint === "register" || endpoint === "token") {
    scheduleCleanup();
  }

  return response;
}
