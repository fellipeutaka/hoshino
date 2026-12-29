import { createFileRoute } from "@tanstack/react-router";

import { TagConfirmation } from "#/features/connections/components/tag-confirmation.tsx";
import { requireAgentAccess } from "#/lib/agent-access.ts";

export const Route = createFileRoute("/settings/confirmations/$confirmationId")(
  {
    component: Confirmation,
    beforeLoad: requireAgentAccess,
    head: () => ({
      meta: [
        { title: "Review an agent’s request · Hoshino" },
        { name: "robots", content: "noindex" },
        // The URL identifies the request.
        { name: "referrer", content: "no-referrer" },
      ],
    }),
  }
);

function Confirmation() {
  const { confirmationId } = Route.useParams();

  // The page keeps no state from another request.
  return (
    <TagConfirmation confirmationId={confirmationId} key={confirmationId} />
  );
}
