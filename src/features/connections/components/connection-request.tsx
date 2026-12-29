import { useMutation, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Button, buttonVariants } from "#/components/ui/button.tsx";
import { signOut } from "#/features/auth/lib/session.ts";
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

import { ReviewPage } from "./review-page.tsx";

const footerLinkClassName = buttonVariants({
  className: "-ml-2.5 min-h-11",
  variant: "link",
});

export function ConnectionRequest() {
  return (
    <ReviewPage
      title="Connect an agent to Hoshino"
      subject="what the agent wants to access"
      footer={
        <footer className="flex flex-wrap gap-x-4 border-t pt-4">
          <Link className={footerLinkClassName} to="/settings/connections">
            Connected apps
          </Link>
          <Link className={footerLinkClassName} to="/privacy">
            Privacy policy
          </Link>
        </footer>
      }
    >
      {({ sessionId, user }) => <Review sessionId={sessionId} user={user} />}
    </ReviewPage>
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
  const { granted, fixed } = permissionsToGrant(permissions, chosen);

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
