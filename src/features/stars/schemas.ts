import { z } from "zod";

export const starsListInputSchema = z.object({
  search: z.string().trim().optional(),
  // FR-004: filter by repo owner/organization
  ownerLogin: z.string().trim().optional(),
});
