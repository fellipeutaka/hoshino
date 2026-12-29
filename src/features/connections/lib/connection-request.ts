import { authClient } from "#/lib/auth-client.ts";

/** Permissions this screen can grant. Later ones need their own disclosure. */
export const grantablePermission = "stars:read";

/** The signed request in the address bar, exactly as the server sent it. */
export function currentRequest() {
  return window.location.search.slice(1);
}

export function signInToReview() {
  void authClient.signIn.social({
    provider: "github",
    callbackURL: window.location.href,
  });
}

/** Answer the request. Better Auth's client then returns to the agent. */
export async function answerConnectionRequest(answer: {
  accept: boolean;
  query: string;
  sessionId: string;
}) {
  const { error } = await authClient.$fetch("/oauth2/consent", {
    method: "POST",
    body: {
      accept: answer.accept,
      oauth_query: answer.query,
      sessionId: answer.sessionId,
      ...(answer.accept && {
        scope: `${grantablePermission} offline_access`,
      }),
    },
  });

  if (error) {
    throw new Error("Could not answer the connection request");
  }
}
