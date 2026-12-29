import { useMutation, useQuery } from "@tanstack/react-query";
import { LogInIcon } from "lucide-react";

import { Button } from "#/components/ui/button.tsx";
import { SessionCheckError } from "#/features/auth/components/session-check-error.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import {
  answerConnectionRequest,
  currentRequest,
  grantablePermission,
  signInToReview,
} from "#/features/connections/lib/connection-request.ts";
import { connectionRequestQueryOptions } from "#/features/connections/queries.ts";
import { immediateMutationOptions } from "#/lib/immediate-mutation.ts";

export function ConnectionRequest() {
  const { user, sessionId, isPending, retry } = useSession();

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-6 px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-tight">
        Connect an agent to Hoshino
      </h1>
      {isPending && (
        <output className="text-muted-foreground">
          Checking your session…
        </output>
      )}
      {!isPending && retry && <SessionCheckError retry={retry} />}
      {!isPending && !retry && !user && (
        <>
          <p>Sign in to review what the agent wants to access.</p>
          <Button
            className="min-h-11 self-start"
            onClick={signInToReview}
            size="lg"
            type="button"
          >
            <LogInIcon aria-hidden="true" data-icon="inline-start" />
            Sign in with GitHub
          </Button>
        </>
      )}
      {!isPending && user && sessionId && (
        <Review key={sessionId} sessionId={sessionId} user={user} />
      )}
    </main>
  );
}

function Review({
  sessionId,
  user,
}: {
  sessionId: string;
  user: { name: string };
}) {
  const query = currentRequest();
  const request = useQuery(connectionRequestQueryOptions(query));

  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- The answer leaves this page and no cached query shows connections.
  const answer = useMutation({
    mutationFn: answerConnectionRequest,
    ...immediateMutationOptions,
  });

  if (request.isPending) {
    return <output className="text-muted-foreground">Loading request…</output>;
  }

  if (request.isError) {
    return (
      <p role="alert">
        This request is invalid or has expired. Start again from your agent.
      </p>
    );
  }

  const { clientName, destination, permissions } = request.data;
  const canApprove = permissions.includes(grantablePermission);
  const answered = answer.isPending || answer.isSuccess;

  return (
    <>
      <p className="wrap-anywhere">
        <strong>{clientName}</strong> wants to read the Hoshino library of{" "}
        <strong>{user.name}</strong>. The client chose this name, so approve
        only if you started the connection.
      </p>
      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight">If you approve</h2>
        {canApprove ? (
          <ul className="list-disc space-y-2 pl-5">
            <li>The agent can read your public starred repositories.</li>
            <li>
              It cannot see private repositories or your tags, and it cannot
              change anything.
            </li>
            <li>It stays connected after you sign out of this browser.</li>
          </ul>
        ) : (
          <p>
            The agent did not ask for access to public starred repositories, so
            there is nothing to approve.
          </p>
        )}
        <p className="text-muted-foreground text-sm wrap-anywhere">
          Your answer goes to {destination}.
        </p>
      </section>
      {answer.isError && (
        <p className="text-destructive text-sm" role="alert">
          Could not send your answer. Reload this page and try again, or start
          again from your agent.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {canApprove && (
          <Button
            className="min-h-11"
            disabled={answered}
            onClick={() => {
              answer.mutate({ accept: true, query, sessionId });
            }}
            size="lg"
            type="button"
          >
            Approve
          </Button>
        )}
        <Button
          className="min-h-11"
          disabled={answered}
          onClick={() => {
            answer.mutate({ accept: false, query, sessionId });
          }}
          size="lg"
          type="button"
          variant="outline"
        >
          Decline
        </Button>
      </div>
      {answered && <output>Returning to your agent…</output>}
    </>
  );
}
