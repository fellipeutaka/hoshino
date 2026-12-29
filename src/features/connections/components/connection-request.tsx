import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { LogInIcon } from "lucide-react";
import { useState } from "react";

import { Button, buttonVariants } from "#/components/ui/button.tsx";
import { SessionCheckError } from "#/features/auth/components/session-check-error.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import { signInAndReturn, signOut } from "#/features/auth/lib/session.ts";
import { PermissionFields } from "#/features/connections/components/permission-fields.tsx";
import {
  answerConnectionRequest,
  basePermission,
  currentRequest,
  permissionsToGrant,
} from "#/features/connections/lib/connection-request.ts";
import type { Permission } from "#/features/connections/lib/connection-request.ts";
import { connectionRequestQueryOptions } from "#/features/connections/queries.ts";
import { immediateMutationOptions } from "#/lib/immediate-mutation.ts";

const footerLinkClassName = buttonVariants({
  className: "-ml-2.5 min-h-11",
  variant: "link",
});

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
          <p>
            Sign in to review what the agent wants to access. Hoshino uses the
            account that is signed in to GitHub in this browser.
          </p>
          <Button
            className="min-h-11 self-start"
            onClick={signInAndReturn}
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
      <footer className="flex flex-wrap gap-x-4 border-t pt-4">
        <Link className={footerLinkClassName} to="/settings/connections">
          Connected apps
        </Link>
        <Link className={footerLinkClassName} to="/privacy">
          Privacy policy
        </Link>
      </footer>
    </main>
  );
}

function Review({
  sessionId,
  user,
}: {
  sessionId: string;
  user: { name: string; email: string };
}) {
  const [chosen, setChosen] = useState<ReadonlySet<Permission>>(new Set());
  const query = currentRequest();
  const request = useQuery(connectionRequestQueryOptions(query));

  // oxlint-disable-next-line react-doctor/query-mutation-missing-invalidation -- The answer leaves this page, and the list of connections loads again when it opens.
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
  const canApprove = permissions.includes(basePermission);
  const granted = permissionsToGrant(permissions, chosen);
  const fixed = new Set<Permission>([basePermission]);

  if (chosen.has("tags:write")) {
    fixed.add("tags:read");
  }

  const answered = answer.isPending || answer.isSuccess;

  return (
    <>
      <div className="space-y-3">
        <p className="wrap-anywhere">
          <strong>{clientName}</strong> wants to access the Hoshino library of{" "}
          <strong>{user.name}</strong> ({user.email}). The client chose its own
          name, so approve only if you started the connection.
        </p>
        <Button
          className="min-h-11"
          disabled={answered}
          onClick={signOut}
          type="button"
          variant="outline"
        >
          Use another account
        </Button>
      </div>
      {canApprove ? (
        <>
          <PermissionFields
            fixed={fixed}
            granted={new Set(granted)}
            offered={permissions}
            onChange={(permission, checked) => {
              const next = new Set(chosen);

              if (checked) {
                next.add(permission);
              } else {
                next.delete(permission);
              }

              setChosen(next);
            }}
          />
          <section className="space-y-3">
            <h2 className="text-xl font-semibold tracking-tight">
              Before you approve
            </h2>
            <ul className="list-disc space-y-2 pl-5">
              <li>
                Hoshino knows which repositories are public or private from your
                last sync. If that changed on GitHub since then, sync your
                library first.
              </li>
              <li>
                The agent stays connected after you sign out of this browser. It
                loses access after 90 days without use, or when you revoke it in
                Connected apps.
              </li>
              <li>
                What the agent reads goes to its client and the AI provider
                behind it. Revoking access later does not delete their copies.
              </li>
            </ul>
          </section>
        </>
      ) : (
        <p>
          The agent did not ask for access to public starred repositories, which
          every connection needs, so there is nothing to approve.
        </p>
      )}
      <p className="text-muted-foreground text-sm wrap-anywhere">
        Your answer goes to {destination}.
      </p>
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
              answer.mutate({ permissions: granted, query, sessionId });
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
            answer.mutate({ permissions: null, query, sessionId });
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
