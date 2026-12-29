import { createFileRoute, notFound } from "@tanstack/react-router";

import { ConnectionRequest } from "#/features/connections/components/connection-request.tsx";
import { agentAccessEnabled } from "#/lib/agent-access.ts";

export const Route = createFileRoute("/connect")({
  component: ConnectionRequest,
  beforeLoad: () => {
    if (!agentAccessEnabled()) {
      // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router throws this value to render a 404.
      throw notFound();
    }
  },
  head: () => ({
    meta: [
      { title: "Connect an agent · Hoshino" },
      { name: "robots", content: "noindex" },
      // The URL carries the pending request.
      { name: "referrer", content: "no-referrer" },
    ],
  }),
});
