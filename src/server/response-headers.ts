// The API, agent endpoints, their OAuth metadata, the consent page and settings.
const unlistedSegments = new Set([
  "api",
  "mcp",
  ".well-known",
  "connect",
  "settings",
]);

function isUnlistedPath(pathname: string) {
  // Match the router's case-insensitive, decoded first segment only.
  const [, segment] = pathname.split("/", 2);

  try {
    return unlistedSegments.has(decodeURIComponent(segment).toLowerCase());
  } catch {
    return false;
  }
}

export function applyResponseHeaders(request: Request, response: Response) {
  const result = new Response(response.body, response);

  // Keep documents, OAuth redirects and API results out of HTTP caches.
  // Public assets are served separately by Cloudflare.
  if (result.headers.get("Cache-Control") !== "no-store") {
    result.headers.set("Cache-Control", "private, no-store");
  }

  if (isUnlistedPath(new URL(request.url).pathname)) {
    result.headers.set("X-Robots-Tag", "noindex");
  }

  return result;
}
