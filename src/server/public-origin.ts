const canonicalOrigin = "https://hoshino.fellipeutaka.com";

// Redirect-following clients can replay arbitrary headers on another origin.
// Limit redirects to ordinary navigation and Cloudflare transport headers.
const navigationHeaders = new Set([
  "accept",
  "accept-encoding",
  "accept-language",
  "cache-control",
  "cdn-loop",
  "cf-connecting-ip",
  "cf-connecting-ipv6",
  "cf-ipcountry",
  "cf-ray",
  "cf-visitor",
  "connection",
  "dnt",
  "host",
  "if-modified-since",
  "if-none-match",
  "pragma",
  "priority",
  "referer",
  "save-data",
  "sec-ch-ua",
  "sec-ch-ua-mobile",
  "sec-ch-ua-platform",
  "sec-fetch-dest",
  "sec-fetch-mode",
  "sec-fetch-site",
  "sec-fetch-user",
  "sec-gpc",
  "te",
  "upgrade-insecure-requests",
  "user-agent",
  "x-forwarded-for",
  "x-forwarded-proto",
  "x-real-ip",
]);

function isVisit({ method, headers }: Request) {
  if (method !== "GET" && method !== "HEAD") {
    return false;
  }

  const mode = headers.get("sec-fetch-mode");

  if (mode && mode !== "navigate") {
    return false;
  }

  // Browsers reselect host-scoped cookies on a document navigation.
  const documentVisit =
    mode === "navigate" && headers.get("sec-fetch-dest") === "document";

  return [...headers.keys()].every(
    (name) =>
      navigationHeaders.has(name) || (documentVisit && name === "cookie")
  );
}

export function legacyResponse(request: Request, authUrl: string) {
  const url = new URL(request.url);

  if (
    url.hostname !== "hoshino.fellipeutaka.workers.dev" ||
    new URL(authUrl).origin !== canonicalOrigin
  ) {
    return null;
  }

  const headers = new Headers({
    "Cache-Control": "no-store",
    "Referrer-Policy": "no-referrer",
  });

  if (url.pathname !== "/" || !isVisit(request)) {
    return new Response(null, { status: 410, headers });
  }

  // An explicit empty fragment prevents inheritance of the old one.
  headers.set("Location", `${canonicalOrigin}/#`);

  return new Response(null, { status: 302, headers });
}
