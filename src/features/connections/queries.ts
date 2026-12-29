import { orpc } from "#/lib/orpc.ts";

export function connectionRequestQueryOptions(query: string) {
  return orpc.connections.describeRequest.queryOptions({
    input: { query },
    retry: false,
  });
}
