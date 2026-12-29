import { env } from "#/config/env.ts";

import { authorizationResponse } from "./authorization-server.ts";
import { mcpResponse } from "./endpoint.ts";
import { renewalScope } from "./scopes.ts";
import { mcpResource } from "./tokens.ts";

const metadataPaths = new Set([
  "/.well-known/oauth-protected-resource",
  "/.well-known/oauth-protected-resource/mcp",
  "/.well-known/oauth-authorization-server/api/auth",
]);

const oauthPrefix = "/api/auth/oauth2/";

// Better Auth also exposes client management, introspection and logout. Agents
// and Hoshino's own pages need only these.
const oauthEndpoints = new Set([
  "authorize",
  "consent",
  "delete-consent",
  "get-consents",
  "register",
  "revoke",
  "token",
]);

function authorizeRequest(request: Request) {
  const url = new URL(request.url);
  const { searchParams } = url;
  const scope = searchParams.get("scope");

  // Always ask. A stored grant must not silently approve another program that
  // presents the same public client ID.
  searchParams.set("prompt", "consent");
  // The page already shows who is signed in and cannot satisfy a session age.
  searchParams.delete("max_age");

  // Clients that omit these would get access they cannot use or renew.
  if (!searchParams.has("resource")) {
    searchParams.set("resource", mcpResource.href);
  }

  if (scope && !scope.split(" ").includes(renewalScope)) {
    searchParams.set("scope", `${scope} ${renewalScope}`);
  }

  return new Request(url, request);
}

/** Answer agent requests, or return null for the web app to handle. */
export async function agentAccessResponse(request: Request) {
  if (env.HOSHINO_MCP !== "1") {
    return null;
  }

  const { pathname } = new URL(request.url);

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

  return await authorizationResponse(request);
}
