import { createFileRoute } from "@tanstack/react-router";

import { ConnectedApps } from "#/features/connections/components/connected-apps.tsx";
import { agentAccessEnabled } from "#/lib/agent-access.ts";
import { publicOrigin } from "#/lib/page-metadata.ts";

export const Route = createFileRoute("/settings/connections")({
  component: Connections,
  loader: () => publicOrigin(),
  head: ({ loaderData }) => ({
    // publicOrigin reads this link when the loader runs again in the browser.
    links: loaderData
      ? [{ rel: "canonical", href: `${loaderData}/settings/connections` }]
      : [],
    meta: [
      { title: "Connected apps · Hoshino" },
      { name: "robots", content: "noindex" },
    ],
  }),
});

function Connections() {
  const origin = Route.useLoaderData();

  return (
    <ConnectedApps endpoint={agentAccessEnabled() ? `${origin}/mcp` : null} />
  );
}
