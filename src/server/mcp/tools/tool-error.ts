import type { ToolErrorResult } from "@modelcontextprotocol/server";
import type { z } from "zod";

import type { UserTagSummary } from "#/server/tags/user-tag.ts";

import type { repositorySchema } from "../repositories.ts";
import type { Permission } from "../scopes.ts";

export type ToolErrorCode =
  | "ambiguous_repository"
  | "idempotency_key_reused"
  | "internal_error"
  | "invalid_cursor"
  | "invalid_input"
  | "not_found"
  | "permission_required"
  | "preview_not_found"
  | "preview_outdated"
  | "tag_exists"
  | "tag_not_found"
  | "too_many_repositories";

/** Facts the agent can act on. Include only what the connection may read. */
interface ToolErrorDetails {
  candidates?: z.infer<typeof repositorySchema>[];
  tag?: UserTagSummary;
  /** Repositories the filters match, and how many one call can change. */
  total?: number;
  limit?: number;
  /** References the agent sent. Hidden and missing ones look the same. */
  unknownRepositories?: (number | string)[];
  /** References the agent sent, never names it did not know. */
  unknownTags?: string[];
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

export function permissionRequired(permission: Permission) {
  return new ToolError(
    "permission_required",
    `This needs the ${permission} permission. The user can grant it by connecting this client to Hoshino again.`
  );
}
