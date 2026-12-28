function isApiPath(pathname: string) {
  // Match the router's case-insensitive, decoded first segment only.
  const [, segment] = pathname.split("/", 2);

  try {
    return decodeURIComponent(segment).toLowerCase() === "api";
  } catch {
    return false;
  }
}

export function applyResponseHeaders(request: Request, response: Response) {
  const result = new Response(response.body, response);

  // Keep documents, OAuth redirects and API results out of HTTP caches.
  // Public assets are served separately by Cloudflare.
  if (!result.headers.get("Cache-Control")?.includes("no-store")) {
    result.headers.set("Cache-Control", "private, no-store");
  }

  if (isApiPath(new URL(request.url).pathname)) {
    result.headers.set("X-Robots-Tag", "noindex");
  }

  return result;
}
