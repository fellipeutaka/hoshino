import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { authClient } from "#/lib/auth-client.ts";

type SessionState = Pick<ReturnType<typeof authClient.useSession>, "data">;

export function useSession() {
  const queryClient = useQueryClient();
  const { data, isPending } = authClient.useSession();
  const [isInitialCheck, setIsInitialCheck] = useState(isPending);

  // Better Auth marks anonymous refreshes as pending again. Only the first
  // check should replace the signed-out page and its focused controls.
  if (isInitialCheck && !isPending) {
    setIsInitialCheck(false);
  }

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
    isPending: isInitialCheck,
  };
}
