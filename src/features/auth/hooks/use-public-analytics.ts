import { useEffect } from "react";

import type { authClient } from "#/lib/auth-client.ts";

const token: unknown = import.meta.env.HOSHINO_ANALYTICS_TOKEN;
const home = "https://hoshino.fellipeutaka.com/";

const publicReferrers = new Set([
  "",
  "https://github.com/",
  "https://www.google.com/",
  "https://www.bing.com/",
  "https://duckduckgo.com/",
]);

function isPublicLanding() {
  if (typeof PerformanceNavigationTiming === "undefined") {
    return false;
  }

  const [navigation] = performance.getEntriesByType("navigation");

  return (
    location.href === home &&
    navigation?.name === home &&
    navigation instanceof PerformanceNavigationTiming &&
    navigation.redirectCount === 0 &&
    publicReferrers.has(document.referrer)
  );
}

// A document which has shown a library must stay unmeasured even after logout.
let measurement: "undecided" | "skipped" | "started" = "undecided";

export function usePublicAnalytics({
  data,
  error,
  isPending,
}: ReturnType<typeof authClient.useSession>) {
  // Removing a script cannot remove its observers. Never render private
  // content here, even when a different tab establishes the session.
  const reload = measurement === "started" && Boolean(data);
  useEffect(() => {
    if (reload) {
      location.reload();
    }
  }, [reload]);

  useEffect(() => {
    if (isPending || measurement !== "undecided") {
      return;
    }

    measurement = "skipped";

    if (
      !import.meta.env.PROD ||
      import.meta.env.MODE !== "production" ||
      !token ||
      error ||
      data !== null ||
      !isPublicLanding()
    ) {
      return;
    }

    const script = document.createElement("script");
    script.src = "https://static.cloudflareinsights.com/beacon.min.js";
    script.type = "module";
    script.crossOrigin = "anonymous";
    script.integrity =
      "sha384-DSBfgE0somecFTMgit0M4sNXN8O0JQ/LGM3DGGPVvgXIPZvW+H1zSYjc6O83LLBv";
    script.dataset.cfBeacon = JSON.stringify({ token, spa: false });
    measurement = "started";
    document.head.insertBefore(script, null);
  }, [isPending, data, error]);

  return reload;
}
