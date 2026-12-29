import { ORPCError } from "@orpc/client";

import { immediateMutationOptions } from "#/lib/immediate-mutation.ts";
import { orpc } from "#/lib/orpc.ts";
import type { client } from "#/lib/orpc.ts";

type Activity = Awaited<ReturnType<typeof client.connections.activity>>;

type ActivityCursor = NonNullable<Activity["nextCursor"]>;

export type Connection = Awaited<
  ReturnType<typeof client.connections.list>
>[number];

export type UndoResult = Awaited<ReturnType<typeof client.connections.undo>>;

export type AgentChange = Activity["changes"][number];

export type TagConfirmation = Awaited<
  ReturnType<typeof client.confirmations.get>
>;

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

/** Pages of what agents changed, for one session like the list above. */
export function activityQueryOptions(sessionId: string) {
  return orpc.connections.activity.infiniteOptions({
    input: (cursor: ActivityCursor | undefined) => ({ sessionId, cursor }),
    initialPageParam: undefined,
    getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
    networkMode: "always",
    retry: false,
  });
}

export function undoChangeMutationOptions() {
  return orpc.connections.undo.mutationOptions(immediateMutationOptions);
}

/** One request that waits for the owner, for one session like the lists above. */
export function confirmationQueryOptions(
  sessionId: string,
  confirmationId: string
) {
  return orpc.confirmations.get.queryOptions({
    input: { sessionId, confirmationId },
    networkMode: "always",
    retry: false,
  });
}

export function approveConfirmationMutationOptions() {
  return orpc.confirmations.approve.mutationOptions(immediateMutationOptions);
}

export function declineConfirmationMutationOptions() {
  return orpc.confirmations.decline.mutationOptions(immediateMutationOptions);
}

export function isNotFound(error: Error) {
  return error instanceof ORPCError && error.status === 404;
}

/** Whether the server refused because the page shows an outdated session. */
export function isSessionError(error: Error) {
  return error instanceof ORPCError && [401, 403].includes(error.status);
}

export function changedRepositoriesQueryOptions(
  sessionId: string,
  changeId: string
) {
  return orpc.connections.changedRepositories.infiniteOptions({
    input: (cursor: string | undefined) => ({ sessionId, changeId, cursor }),
    initialPageParam: undefined,
    getNextPageParam: ({ nextCursor }) => nextCursor ?? undefined,
    networkMode: "always",
    retry: false,
  });
}
