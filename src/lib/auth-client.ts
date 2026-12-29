import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  // useSession checks every return, including rapid switches and history restores.
  sessionOptions: { refetchOnWindowFocus: false },
});
