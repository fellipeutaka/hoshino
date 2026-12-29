import type {
  CallToolResult,
  McpServer,
  StandardSchemaWithJSON,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import type { AgentConnection } from "../access.ts";
import { enabledPermissions } from "../scopes.ts";
import type { Permission } from "../scopes.ts";
import { insufficientPermission, ToolError } from "./tool-error.ts";

interface ToolDefinition<
  Input extends z.ZodObject,
  Output extends z.ZodObject,
> {
  name: string;
  title: string;
  description: string;
  annotations: ToolAnnotations;
  /** Hide the tool while this is disabled and refuse connections without it. */
  permission?: Permission;
  /** Use a strict object, so a misspelled argument is not silently ignored. */
  input: Input;
  output: Output;
  /** Throw a ToolError to tell the agent what to do differently. */
  run: (
    input: z.output<Input>,
    connection: AgentConnection
  ) => z.output<Output> | Promise<z.output<Output>>;
}

// The SDK describes invalid arguments in plain text. Advertise the schema but
// leave checking to the tool, so every error has the same shape.
function advertise(schema: z.ZodObject): StandardSchemaWithJSON {
  const { jsonSchema } = schema["~standard"];

  return {
    "~standard": {
      version: 1,
      vendor: "zod",
      jsonSchema,
      validate: (value) => ({ value }),
    },
  };
}

// Failed D1 queries carry account IDs and SQL. Neither the agent nor the logs
// may see them, and the SDK would send the message as it is.
function unexpectedError(tool: string, error: string) {
  console.error({ event: "mcp_tool_failure", tool, error });

  return new ToolError(
    "internal_error",
    "Hoshino could not complete this request. Try again later."
  );
}

/** Describe a tool once and register it for the connection of each request. */
export function defineTool<
  Input extends z.ZodObject,
  Output extends z.ZodObject,
>({
  name,
  permission,
  input,
  output,
  run,
  ...details
}: ToolDefinition<Input, Output>) {
  return (server: McpServer, connection: AgentConnection) => {
    if (permission && !enabledPermissions.includes(permission)) {
      return;
    }

    const outputSchema: StandardSchemaWithJSON = output;

    server.registerTool(
      name,
      { ...details, inputSchema: advertise(input), outputSchema },
      async (args): Promise<CallToolResult> => {
        try {
          if (permission && !connection.permissions.includes(permission)) {
            throw insufficientPermission(permission);
          }

          const parsed = input.safeParse(args);

          if (!parsed.success) {
            throw new ToolError("invalid_input", z.prettifyError(parsed.error));
          }

          // Parsing drops anything the output schema does not name.
          const structuredContent = output.parse(
            await run(parsed.data, connection)
          );

          return {
            content: [
              { type: "text", text: JSON.stringify(structuredContent) },
            ],
            structuredContent,
          };
        } catch (error) {
          const failure =
            error instanceof ToolError
              ? error
              : unexpectedError(
                  name,
                  error instanceof Error ? error.name : "unknown"
                );

          return failure.toResult();
        }
      }
    );
  };
}
