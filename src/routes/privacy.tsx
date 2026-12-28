import { createFileRoute } from "@tanstack/react-router";

import { PrivacyPolicy } from "#/features/privacy/components/privacy-policy.tsx";

export const Route = createFileRoute("/privacy")({
  component: PrivacyPolicy,
  head: () => ({ meta: [{ title: "Privacy policy · Hoshino" }] }),
});
