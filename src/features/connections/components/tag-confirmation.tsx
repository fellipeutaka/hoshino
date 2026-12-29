import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { LogInIcon } from "lucide-react";
import { useId, useRef } from "react";

import { Button } from "#/components/ui/button.tsx";
import { UtcTime } from "#/components/utc-time.tsx";
import { SessionCheckError } from "#/features/auth/components/session-check-error.tsx";
import { useSession } from "#/features/auth/hooks/use-session.ts";
import {
  recheckSession,
  signInAndReturn,
  signOut,
} from "#/features/auth/lib/session.ts";
import {
  describeEnd,
  describeProblem,
  describeRepository,
  describeRequest,
} from "#/features/connections/lib/tag-confirmations.ts";
import {
  activityQueryOptions,
  approveConfirmationMutationOptions,
  confirmationQueryOptions,
  declineConfirmationMutationOptions,
  isNotFound,
  isSessionError,
} from "#/features/connections/queries.ts";
import type { TagConfirmation as Confirmation } from "#/features/connections/queries.ts";
import { starsListQueryOptions } from "#/features/stars/queries.ts";
import { userTagsQueryOptions } from "#/features/tags/queries.ts";

interface Owner {
  name: string;
  email: string;
}

export function TagConfirmation({
  confirmationId,
}: {
  confirmationId: string;
}) {
  const { user, sessionId, isPending, retry } = useSession();

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col gap-6 px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-tight">
        Review an agent’s request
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
            Sign in to review the change. Hoshino uses the account that is
            signed in to GitHub in this browser.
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
        <Review
          confirmationId={confirmationId}
          key={sessionId}
          owner={user}
          sessionId={sessionId}
        />
      )}
    </main>
  );
}

function Review({
  confirmationId,
  sessionId,
  owner,
}: {
  confirmationId: string;
  sessionId: string;
  owner: Owner;
}) {
  const request = useQuery(confirmationQueryOptions(sessionId, confirmationId));

  if (request.isPending) {
    return <output className="text-muted-foreground">Loading request…</output>;
  }

  // Also when a request that was shown before is gone now.
  if (request.isError && isNotFound(request.error)) {
    return (
      <>
        <p className="wrap-anywhere" role="alert">
          This request is not available for {owner.name} ({owner.email}). It may
          belong to another account, or the agent may have lost access.
        </p>
        <Button
          className="min-h-11 self-start"
          onClick={signOut}
          type="button"
          variant="outline"
        >
          Use another account
        </Button>
      </>
    );
  }

  if (request.isError) {
    const { error, refetch } = request;

    return (
      <div className="flex flex-wrap items-center gap-2" role="alert">
        Could not load this request.
        <Button
          className="min-h-11"
          onClick={() => {
            if (isSessionError(error)) {
              recheckSession();
            } else {
              void refetch();
            }
          }}
          type="button"
          variant="outline"
        >
          Try again
        </Button>
      </div>
    );
  }

  return (
    <RequestDetails
      owner={owner}
      request={request.data}
      sessionId={sessionId}
    />
  );
}

/** Answer a request, then keep the keyboard where the page continues. */
function useAnswer(sessionId: string, confirmationId: string) {
  const queryClient = useQueryClient();
  const { queryKey } = confirmationQueryOptions(sessionId, confirmationId);
  const outcome = useRef<HTMLOutputElement>(null);
  const declineButton = useRef<HTMLButtonElement>(null);

  const handlers = {
    onSuccess: (answered: Confirmation) => {
      queryClient.setQueryData(queryKey, answered);

      // The pressed button can be about to disappear.
      if (answered.status === "pending") {
        declineButton.current?.focus();
      } else {
        outcome.current?.focus();
      }

      if (answered.status === "approved") {
        for (const changed of [
          userTagsQueryOptions().queryKey,
          // Repositories show the names of their tags.
          starsListQueryOptions({}).queryKey,
          activityQueryOptions(sessionId).queryKey,
        ]) {
          void queryClient.invalidateQueries({ queryKey: changed });
        }
      }
    },
    onError: (error: Error) => {
      if (isSessionError(error)) {
        recheckSession();
      } else if (isNotFound(error)) {
        void queryClient.invalidateQueries({ queryKey });
      }
    },
  };

  const approval = useMutation({
    ...approveConfirmationMutationOptions(),
    ...handlers,
  });

  const refusal = useMutation({
    ...declineConfirmationMutationOptions(),
    ...handlers,
  });

  return {
    outcome,
    declineButton,
    isPending: approval.isPending || refusal.isPending,
    isError: approval.isError || refusal.isError,
    /** An answer that left the request open without saying why. */
    isUnsettled: approval.isSuccess || refusal.isSuccess,
    handleApprove: () => {
      refusal.reset();
      approval.mutate({ sessionId, confirmationId });
    },
    handleDecline: () => {
      approval.reset();
      refusal.mutate({ sessionId, confirmationId });
    },
  };
}

function RequestDetails({
  request,
  sessionId,
  owner,
}: {
  request: Confirmation;
  sessionId: string;
  owner: Owner;
}) {
  const answer = useAnswer(sessionId, request.id);
  const text = describeRequest(request);
  const problem = describeProblem(request);
  const isOpen = request.status === "pending";

  return (
    <>
      <div className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight wrap-anywhere">
          {isOpen ? `${text.title}?` : text.title}
        </h2>
        <p className="wrap-anywhere">
          <strong>{request.clientName}</strong> asked for this change in the
          library of <strong>{owner.name}</strong> ({owner.email}).
          {isOpen && ` ${text.effect}`}
        </p>
        <dl className="[&_dt]:text-muted-foreground grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
          <dt>Agent connected</dt>
          <dd>
            <UtcTime value={request.connectedAt} />
          </dd>
          <dt>Asked</dt>
          <dd>
            <UtcTime value={request.requestedAt} />
          </dd>
          {isOpen && (
            <>
              <dt>Answer by</dt>
              <dd>
                <UtcTime value={request.expiresAt} />
              </dd>
            </>
          )}
        </dl>
      </div>
      {isOpen && !problem && (
        <AffectedRepositories repositories={request.repositories} />
      )}
      {isOpen && problem && (
        <p className="wrap-anywhere" role="alert">
          {problem}
        </p>
      )}
      <output
        className="block rounded-md wrap-anywhere outline-offset-4 empty:sr-only"
        ref={answer.outcome}
        tabIndex={-1}
      >
        {describeEnd(request)}
      </output>
      {request.status === "approved" && (
        <p>
          You can undo it for 30 days in{" "}
          <Link
            className="text-primary underline underline-offset-4"
            to="/settings/connections"
          >
            Connected apps
          </Link>
          .
        </p>
      )}
      {isOpen && (
        <>
          {(answer.isError || (answer.isUnsettled && !problem)) && (
            <p className="text-destructive text-sm" role="alert">
              Could not confirm your answer. Try again.
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            {!problem && (
              <Button
                className="min-h-11"
                disabled={answer.isPending}
                focusableWhenDisabled
                onClick={answer.handleApprove}
                size="lg"
                type="button"
                variant={text.isDestructive ? "destructive" : "default"}
              >
                {text.approve}
              </Button>
            )}
            <Button
              className="min-h-11"
              disabled={answer.isPending}
              focusableWhenDisabled
              onClick={answer.handleDecline}
              ref={answer.declineButton}
              size="lg"
              type="button"
              variant="outline"
            >
              Decline
            </Button>
          </div>
        </>
      )}
    </>
  );
}

/** Every repository with the tag, including those the agent cannot see. */
function AffectedRepositories({
  repositories,
}: Pick<Confirmation, "repositories">) {
  const heading = useId();

  if (repositories.length === 0) {
    return <p>No repository has this tag.</p>;
  }

  return (
    <section className="space-y-3">
      <h3 className="font-semibold" id={heading}>
        Repositories with this tag
      </h3>
      <p>
        This tag is on{" "}
        {repositories.length === 1
          ? "1 repository"
          : `${repositories.length} repositories`}
        . Only you see this list. It includes repositories the agent may not
        have access to, and inactive ones that no longer appear in your library.
      </p>
      <section
        aria-labelledby={heading}
        className="focus-visible:ring-ring max-h-80 overflow-y-auto rounded-lg border focus-visible:ring-2 focus-visible:outline-none"
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Not every browser lets a keyboard scroll it otherwise.
        tabIndex={0}
      >
        <ul aria-labelledby={heading} className="divide-y">
          {repositories.map((repository) => {
            const facts = describeRepository(repository);

            return (
              <li
                className="flex flex-wrap justify-between gap-x-4 px-3 py-2 text-sm"
                key={repository.githubRepoId}
              >
                <span className="min-w-0 wrap-anywhere">
                  {repository.fullName}
                </span>{" "}
                {facts && (
                  <span className="text-muted-foreground">{facts}</span>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </section>
  );
}
