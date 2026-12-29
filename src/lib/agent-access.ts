import { notFound } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";

import { env } from "#/config/env.ts";

/** Whether the server marked this document. Only the browser can call it. */
export function documentHasAgentAccess() {
  return document.documentElement.dataset.agentAccess === "1";
}

/**
 * The server decides and marks the document, so the browser knows the answer
 * on every page it opens from there.
 */
export const agentAccessEnabled = createIsomorphicFn()
  .server(() => env.HOSHINO_MCP === "1")
  .client(documentHasAgentAccess);

/** Use as `beforeLoad` on pages that exist only with agent access. */
export function requireAgentAccess() {
  if (!agentAccessEnabled()) {
    // oxlint-disable-next-line typescript/only-throw-error -- TanStack Router throws this value to render a 404.
    throw notFound();
  }
}
