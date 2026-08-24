import { z } from "zod";

export const userTagSchema = z.object({
  id: z.string(),
  name: z.string(),
});

export type UserTag = z.infer<typeof userTagSchema>;
