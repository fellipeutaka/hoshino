import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

import { authClient } from "#/lib/auth-client.ts";

import { usePublicAnalytics } from "./use-public-analytics.ts";

type SessionState = Pick<ReturnType<typeof authClient.useSession>, "data">;

export function useSession() {
  const queryClient = useQueryClient();
  const session = authClient.useSession();
  const reload = usePublicAnalytics(session);
  const data = reload ? null : session.data;

  // Clear shared query keys before React renders a different account, even
  // when another tab switches accounts without an intermediate sign-out.
  useEffect(
    () =>
      authClient.$store.atoms.session.listen(
        (next: SessionState, previous: SessionState) => {
          if (previous.data?.user.id !== next.data?.user.id) {
            queryClient.clear();
          }
        }
      ),
    [queryClient]
  );

  return {
    user: data?.user,
    sessionId: data?.session.id,
    isPending: reload || session.isPending,
  };
}
