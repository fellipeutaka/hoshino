import { ORPCError } from "@orpc/client";

import { immediateMutationOptions } from "#/lib/immediate-mutation.ts";
import { orpc } from "#/lib/orpc.ts";

export function connectionRequestQueryOptions(query: string) {
  return orpc.connections.describeRequest.queryOptions({
    input: { query },
    retry: false,
  });
}

/** The list belongs to one session, so accounts never share a cache entry. */
export function connectionsQueryOptions(sessionId: string) {
  return orpc.connections.list.queryOptions({
    input: { sessionId },
    networkMode: "always",
    retry: false,
  });
}

export function revokeConnectionMutationOptions() {
  return orpc.connections.revoke.mutationOptions(immediateMutationOptions);
}

/** Whether the server refused because the page shows an outdated session. */
export function isSessionError(error: Error) {
  return error instanceof ORPCError && [401, 403].includes(error.status);
}
