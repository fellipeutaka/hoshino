import { z } from "zod";

export const starsListInputSchema = z.object({
  search: z.string().trim().optional(),
  // FR-004: filter by repo owner/organization
  ownerLogin: z.string().trim().optional(),
  // FR-005 / BR-004: filter by one or more primary languages.
  languages: z
    .array(z.string().trim())
    .transform((languages) => [...new Set(languages)].filter(Boolean))
    .optional(),
});
