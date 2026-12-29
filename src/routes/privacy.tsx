import { createFileRoute } from "@tanstack/react-router";

import { PrivacyPolicy } from "#/features/privacy/components/privacy-policy.tsx";
import { agentAccessEnabled } from "#/lib/agent-access.ts";
import { pageMetadata, publicOrigin } from "#/lib/page-metadata.ts";

export const Route = createFileRoute("/privacy")({
  component: Privacy,
  loader: () => publicOrigin(),
  head: ({ loaderData }) =>
    pageMetadata(loaderData, {
      path: "/privacy",
      title: "Privacy policy · Hoshino",
      description:
        "Learn which GitHub permissions Hoshino requests, what data it stores and how to export your library or delete your account.",
    }),
});

function Privacy() {
  return <PrivacyPolicy agentAccess={agentAccessEnabled()} />;
}
