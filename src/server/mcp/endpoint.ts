import {
  createMcpHandler,
  getOAuthProtectedResourceMetadataUrl,
  McpServer,
  originValidationResponse,
  requireBearerAuth,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import { connectionSchema, verifyAccessToken } from "./access.ts";
import { limitResponse } from "./limits.ts";
import { basePermission } from "./scopes.ts";
import { mcpResource } from "./tokens.ts";

const authenticate = requireBearerAuth({
  verifier: { verifyAccessToken },
  expectedResource: mcpResource,
  requiredScopes: [basePermission],
  resourceMetadataUrl: getOAuthProtectedResourceMetadataUrl(mcpResource),
});

// Each request gets its own server, so nothing outlives it in the isolate.
const handler = createMcpHandler(({ authInfo }) => {
  const connection = connectionSchema.parse(authInfo?.extra);
  const server = new McpServer({ name: "hoshino", version: "1.0.0" });

  server.registerTool(
    "get_connection",
    {
      title: "Get connection",
      description:
        "Show which permissions the user granted to this Hoshino connection.",
      annotations: { readOnlyHint: true },
      outputSchema: z.object({
        client: z.string(),
        permissions: z.array(z.string()),
      }),
    },
    () => {
      const structuredContent = {
        client: connection.clientName,
        permissions: connection.permissions,
      };

      return {
        content: [{ type: "text", text: JSON.stringify(structuredContent) }],
        structuredContent,
      };
    }
  );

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
    return authInfo;
  }

  return (
    (await limitResponse(request, connectionSchema.parse(authInfo.extra))) ??
    (await handler.fetch(request, { authInfo }))
  );
}
