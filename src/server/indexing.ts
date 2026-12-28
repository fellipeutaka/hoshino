function isApiPath(pathname: string) {
  // Match the router's case-insensitive, decoded first segment only.
  const [, segment] = pathname.split("/", 2);

  try {
    return decodeURIComponent(segment).toLowerCase() === "api";
  } catch {
    return false;
  }
}

export function applyIndexingPolicy(request: Request, response: Response) {
  if (!isApiPath(new URL(request.url).pathname)) {
    return response;
  }

  const apiResponse = new Response(response.body, response);
  apiResponse.headers.set("X-Robots-Tag", "noindex");

  return apiResponse;
}
