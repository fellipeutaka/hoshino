import { z } from "zod";

/** What an agent gets for a change that waits for the user. */
export const confirmationOutputSchema = z.object({
  status: z.literal("pending_confirmation"),
  confirmationId: z.string().describe("Pass this to get_confirmation_status"),
  url: z.string().describe("Give this link to the user"),
  expiresAt: z.iso.datetime().describe("The user can answer until this time"),
});
