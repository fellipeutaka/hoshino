import { z } from "zod";

import { defineTool } from "./define-tool.ts";

export const getConnection = defineTool({
  name: "get_connection",
  title: "Get connection",
  description:
    "Show which permissions the user granted to this Hoshino connection.",
  annotations: { readOnlyHint: true },
  input: z.strictObject({}),
  output: z.object({
    client: z.string(),
    permissions: z.array(z.string()),
  }),
  run: (_input, { clientName, permissions }) => ({
    client: clientName,
    permissions,
  }),
});
