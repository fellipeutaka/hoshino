import { ORPCError } from "@orpc/server";
import { z } from "zod";

import { env } from "#/config/env.ts";
import {
  approveConfirmation,
  declineConfirmation,
  findConfirmation,
} from "#/server/mcp/confirmations.ts";
import { authorized } from "#/server/middleware/auth.ts";

import { assertCurrentPage, pageSchema } from "./connections.ts";

/**
 * Do something with a pending request of the signed-in user. A request from
 * another account looks the same as one that does not exist.
 */
function confirmationProcedure(
  run: (
    userId: string,
    confirmationId: string
  ) => ReturnType<typeof findConfirmation>
) {
  return authorized
    .input(pageSchema.extend({ confirmationId: z.string() }))
    .handler(async ({ context, input }) => {
      if (env.HOSHINO_MCP !== "1") {
        throw new ORPCError("NOT_FOUND");
      }

      assertCurrentPage(input, context.session);

      const confirmation = await run(context.user.id, input.confirmationId);

      if (!confirmation) {
        throw new ORPCError("NOT_FOUND");
      }

      return confirmation;
    });
}

/** Show a request. Opening a link never answers it. */
export const get = confirmationProcedure(findConfirmation);
export const approve = confirmationProcedure(approveConfirmation);
export const decline = confirmationProcedure(declineConfirmation);

export default { get, approve, decline };
