import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
// oxlint-disable-next-line react-doctor/no-flush-sync -- A history snapshot can freeze the page before a deferred render hides private content.
import { flushSync } from "react-dom";

import { authClient } from "#/lib/auth-client.ts";

import { usePublicAnalytics } from "./use-public-analytics.ts";

type SessionState = Pick<ReturnType<typeof authClient.useSession>, "data">;

export function useSession() {
  const queryClient = useQueryClient();

  const session = authClient.useSession();
  const { error, refetch } = session;

  const [isInitialCheck, setIsInitialCheck] = useState(session.isPending);
  const [suspended, setSuspended] = useState(false);
  const isChecking = suspended || session.isPending || session.isRefetching;

  const { reload, scriptPending } = usePublicAnalytics({
    ...session,
    isPending: isChecking,
  });

  const data = reload ? null : session.data;

  // Better Auth marks anonymous refreshes as pending again. Keep the public
  // page mounted after the first check, but always reverify retained accounts.
  if (isInitialCheck && !session.isPending) {
    setIsInitialCheck(false);
  }

  useEffect(() => {
    function suspend() {
      flushSync(() => {
        setSuspended(true);
      });
    }

    async function resume() {
      suspend();
      await refetch();

      if (!document.hidden) {
        setSuspended(false);
      }
    }

    function onVisibilityChange() {
      if (document.hidden) {
        suspend();
      } else {
        void resume();
      }
    }

    function onPageShow(event: PageTransitionEvent) {
      if (event.persisted && !document.hidden) {
        void resume();
      }
    }

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", suspend);
    window.addEventListener("pageshow", onPageShow);

    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", suspend);
      window.removeEventListener("pageshow", onPageShow);
    };
  }, [refetch]);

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

  // On network errors Better Auth retains the last successful response.
  return {
    // Only use this key to retain hidden state until identity is confirmed.
    retainedUserId: data?.user.id,
    user: error ? undefined : data?.user,
    sessionId: error ? undefined : data?.session.id,
    isPending: reload || isInitialCheck || (data !== null && isChecking),
    scriptPending,
    retry: error ? refetch : undefined,
  };
}
