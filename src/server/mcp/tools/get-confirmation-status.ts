import { z } from "zod";

import { requestStatus } from "../confirmations.ts";
import { defineTool } from "./define-tool.ts";
import { ToolError } from "./tool-error.ts";

const agentStatuses = {
  pending: "pending_confirmation",
  approved: "approved",
  declined: "declined",
  expired: "expired",
} as const;

export const getConfirmationStatus = defineTool({
  name: "get_confirmation_status",
  title: "Get confirmation status",
  description:
    "Check whether the user has answered a request this connection made, such as one from rename_tag or delete_tag. approved means the change is done. declined and expired mean nothing changed. Do not repeat a declined request unless the user asks for it.",
  annotations: { readOnlyHint: true },
  permission: "tags:write",
  input: z.strictObject({ confirmationId: z.string().min(1) }),
  output: z.object({
    status: z.enum(agentStatuses),
    confirmationId: z.string(),
    expiresAt: z.iso.datetime().describe("The user can answer until this time"),
    operationId: z
      .string()
      .optional()
      .describe(
        "Identifies the change in the user's Hoshino activity. Only when approved."
      ),
  }),
  run: async ({ confirmationId }, connection) => {
    const request = await requestStatus(connection, confirmationId);

    if (!request) {
      throw new ToolError(
        "not_found",
        "This connection made no request with this confirmationId in the last 30 days."
      );
    }

    const { status, expiresAt, changeId } = request;

    return {
      status: agentStatuses[status],
      confirmationId,
      expiresAt: expiresAt.toISOString(),
      operationId: changeId ?? undefined,
    };
  },
});
