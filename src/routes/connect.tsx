import { createFileRoute } from "@tanstack/react-router";

import { ConnectionRequest } from "#/features/connections/components/connection-request.tsx";
import { requireAgentAccess } from "#/lib/agent-access.ts";

export const Route = createFileRoute("/connect")({
  component: ConnectionRequest,
  beforeLoad: requireAgentAccess,
  head: () => ({
    meta: [
      { title: "Connect an agent · Hoshino" },
      { name: "robots", content: "noindex" },
      // The URL carries the pending request.
      { name: "referrer", content: "no-referrer" },
    ],
  }),
});
