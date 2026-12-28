import { useEffect, useState } from "react";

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

function loadBeacon(onSettled: () => void) {
  const script = document.createElement("script");
  script.src = "https://static.cloudflareinsights.com/beacon.min.js";
  script.type = "module";
  script.crossOrigin = "anonymous";
  script.integrity =
    "sha384-DSBfgE0somecFTMgit0M4sNXN8O0JQ/LGM3DGGPVvgXIPZvW+H1zSYjc6O83LLBv";
  script.dataset.cfBeacon = JSON.stringify({ token, spa: false });

  function settle() {
    script.removeEventListener("load", settle);
    script.removeEventListener("error", settle);
    onSettled();
  }

  script.addEventListener("load", settle);
  script.addEventListener("error", settle);
  document.head.insertBefore(script, null);
}

// A document which has shown a library must stay unmeasured even after logout.
let measurement: "undecided" | "skipped" | "started" = "undecided";

export function usePublicAnalytics({
  data,
  error,
  isPending,
}: ReturnType<typeof authClient.useSession>) {
  const [scriptSettled, setScriptSettled] = useState(
    () => measurement !== "undecided"
  );

  const eligible =
    measurement === "undecided" &&
    import.meta.env.PROD &&
    import.meta.env.MODE === "production" &&
    Boolean(token) &&
    !isPending &&
    !error &&
    data === null &&
    isPublicLanding();

  // The beacon reads the current URL when it executes. Use a new document
  // for navigation until the script has loaded or failed.
  const scriptPending =
    !scriptSettled && (measurement === "started" || eligible);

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

    // Navigation can change the URL between render and this effect.
    if (!eligible || location.href !== home) {
      return;
    }

    measurement = "started";
    loadBeacon(() => {
      setScriptSettled(true);
    });
  }, [isPending, eligible]);

  return { reload, scriptPending };
}
