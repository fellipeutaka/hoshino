import type { ToolErrorResult } from "@modelcontextprotocol/server";
import type { z } from "zod";

import type { repositorySchema } from "../repositories.ts";

export type ToolErrorCode =
  | "ambiguous_repository"
  | "internal_error"
  | "invalid_cursor"
  | "invalid_input"
  | "not_found"
  | "permission_required";

/** Facts the agent can act on. Include only what the connection may read. */
interface ToolErrorDetails {
  candidates?: z.infer<typeof repositorySchema>[];
}

/** An error the agent reads as `{ error: { code, message, ...details } }`. */
export class ToolError extends Error {
  readonly code: ToolErrorCode;
  readonly details: ToolErrorDetails;

  constructor(
    code: ToolErrorCode,
    message: string,
    details: ToolErrorDetails = {}
  ) {
    super(message);
    this.name = "ToolError";
    this.code = code;
    this.details = details;
  }

  toResult(): ToolErrorResult {
    const { code, message, details } = this;

    // Text only. Some clients check structured content against the output
    // schema even when the result is an error.
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({ error: { code, message, ...details } }),
        },
      ],
    };
  }
}
