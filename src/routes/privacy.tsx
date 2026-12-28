import { createFileRoute } from "@tanstack/react-router";

import { PrivacyPolicy } from "#/features/privacy/components/privacy-policy.tsx";
import { pageMetadata, publicOrigin } from "#/lib/page-metadata.ts";

export const Route = createFileRoute("/privacy")({
  component: PrivacyPolicy,
  loader: () => publicOrigin(),
  head: ({ loaderData }) =>
    pageMetadata(loaderData, {
      path: "/privacy",
      title: "Privacy policy · Hoshino",
      description:
        "Learn which GitHub permissions Hoshino requests, what data it stores and how to export your library or delete your account.",
    }),
});
