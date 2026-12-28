// Keep edge-injected scripts out of every HTML document, including errors.
export function preventHtmlTransformation(response: Response) {
  if (!response.headers.get("content-type")?.startsWith("text/html")) {
    return response;
  }

  const page = new Response(response.body, response);
  page.headers.append("Cache-Control", "no-transform");

  return page;
}
