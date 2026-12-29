import { createFileRoute } from "@tanstack/react-router";

import { downloadLibrary } from "#/server/library-export.ts";

export const Route = createFileRoute("/api/library/export")({
  server: {
    handlers: { GET: downloadLibrary },
  },
});
