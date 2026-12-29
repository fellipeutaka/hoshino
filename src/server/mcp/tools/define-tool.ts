import type {
  CallToolResult,
  McpServer,
  StandardSchemaWithJSON,
  ToolAnnotations,
} from "@modelcontextprotocol/server";
import { z } from "zod";

import type { WriteLimits } from "#/config/mcp-limits.ts";

import type { AgentConnection } from "../access.ts";
import { enabledPermissions } from "../scopes.ts";
import type { Permission } from "../scopes.ts";
import { permissionRequired, ToolError } from "./tool-error.ts";

/** A JSON object received before the tool validates its own arguments. */
export const toolArguments = z.record(z.string(), z.unknown());

/** The most D1 rows a call may read, apart from unusual libraries. */
export interface ReadCost {
  /** How many times it reads the whole library. */
  passes: number;
  /** Rows it reads whatever the size of the library. */
  rows: number;
}

type WriteUnit = Exclude<
  WriteLimits["connection"][number]["unit"],
  "requests" | "bytes"
>;

type WriteCost = Partial<Record<WriteUnit, number>>;

type ToolDefinition<Input extends z.ZodObject, Output extends z.ZodObject> = {
  name: string;
  title: string;
  description: string;
  /** Use a strict object, so a misspelled argument is not silently ignored. */
  input: Input;
  output: Output;
  /** Throw a ToolError to tell the agent what to do differently. */
  run: (
    input: z.output<Input>,
    connection: AgentConnection
  ) => z.output<Output> | Promise<z.output<Output>>;
} & (
  | {
      annotations: ToolAnnotations & { readOnlyHint: true };
      permission?: Permission;
      /** Omit for indexed lookups. Checked against D1 in mcp-read-costs.workers.test.ts. */
      cost?: (input: z.output<Input>, connection: AgentConnection) => ReadCost;
      writeCost?: never;
    }
  | {
      annotations: ToolAnnotations & { readOnlyHint: false };
      permission: "tags:write";
      cost?: never;
      /** Invalid arguments still incur fixed charges, but reserve no batch work. */
      writeCost: (input: z.output<Input> | undefined) => WriteCost;
    }
);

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

const lookupCost: ReadCost = { passes: 0, rows: 100 };
const noCost: ReadCost = { passes: 0, rows: 0 };

/** Describe a tool once and register it for the connection of each request. */
export function defineTool<
  Input extends z.ZodObject,
  Output extends z.ZodObject,
>({
  name,
  permission,
  input,
  output,
  cost = () => lookupCost,
  writeCost,
  run,
  ...details
}: ToolDefinition<Input, Output>) {
  function costOf(
    args: z.infer<typeof toolArguments>,
    connection: AgentConnection
  ) {
    const parsed = input.safeParse(args);

    // Invalid arguments are refused before anything is read.
    return parsed.success ? cost(parsed.data, connection) : noCost;
  }

  const writeCostOf =
    writeCost &&
    ((args: z.infer<typeof toolArguments>) =>
      writeCost(input.safeParse(args).data));

  function register(server: McpServer, connection: AgentConnection) {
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
            throw permissionRequired(permission);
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
  }

  return {
    name,
    costOf,
    register,
    writeCostOf,
  };
}
