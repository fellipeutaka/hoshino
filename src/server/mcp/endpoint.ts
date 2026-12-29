import {
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  McpServer,
  originValidationResponse,
  requireBearerAuth,
} from "@modelcontextprotocol/server";

import {
  connectionSchema,
  librarySchema,
  verifyAccessToken,
} from "./access.ts";
import { recordUse } from "./connections.ts";
import { limitResponse } from "./limits.ts";
import { basePermission, enabledPermissions } from "./scopes.ts";
import { mcpResource } from "./tokens.ts";
import { tools } from "./tools/index.ts";

const authenticate = requireBearerAuth({
  verifier: { verifyAccessToken },
  expectedResource: mcpResource,
  requiredScopes: [basePermission],
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpResource),
});

/**
 * Name every permission in the challenge. Clients request exactly what it
 * lists, and the SDK lists only the one a token must have, so users could not
 * choose to share more.
 */
function offerPermissions(challenge: Response) {
  const header = challenge.headers
    .get("WWW-Authenticate")
    ?.replace(/scope="[^"]*"/u, `scope="${enabledPermissions.join(" ")}"`);

  if (header) {
    challenge.headers.set("WWW-Authenticate", header);
  }

  return challenge;
}

// Each request gets its own server, so nothing outlives it in the isolate.
const handler = createMcpHandler(({ authInfo }) => {
  const connection = connectionSchema.parse(authInfo?.extra);
  const server = new McpServer({ name: "hoshino", version: "1.0.0" });

  for (const { register } of tools) {
    register(server, connection);
  }

  return server;
});

/** Serve one stateless Streamable HTTP request at `/mcp`. */
export async function mcpResponse(request: Request) {
  // Agents send no Origin. Refuse pages on other sites before reading tokens.
  const rejected = originValidationResponse(request, [mcpResource.hostname]);

  if (rejected) {
    return rejected;
  }

  const authInfo = await authenticate(request);

  if (authInfo instanceof Response) {
    return authInfo.status === 401 ? offerPermissions(authInfo) : authInfo;
  }

  const connection = connectionSchema.parse(authInfo.extra);

  const refused = await limitResponse(
    request,
    connection,
    librarySchema.parse(authInfo.extra)
  );

  if (refused) {
    return refused;
  }

  recordUse(connection);

  return await handler.fetch(request, { authInfo });
}
