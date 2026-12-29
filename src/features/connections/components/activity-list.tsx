import {
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "#/components/ui/empty.tsx";
import { Item, ItemActions, ItemContent } from "#/components/ui/item.tsx";
import { UtcTime } from "#/components/utc-time.tsx";
import { recheckSession } from "#/features/auth/lib/session.ts";
import {
  assignments,
  describeChange,
  describeOutcome,
  describeSkipped,
  describeUndoError,
  hasMoreDetails,
  nameTags,
  shownNames,
} from "#/features/connections/lib/agent-changes.ts";
import {
  activityQueryOptions,
  isSessionError,
  undoChangeMutationOptions,
} from "#/features/connections/queries.ts";
import type { AgentChange } from "#/features/connections/queries.ts";
import { starsListQueryOptions } from "#/features/stars/queries.ts";
import { userTagsQueryOptions } from "#/features/tags/queries.ts";

import { ChangedRepositories } from "./changed-repositories.tsx";

export function ActivityList({ sessionId }: { sessionId: string }) {
  const activity = useInfiniteQuery(activityQueryOptions(sessionId));
  const list = useRef<HTMLUListElement>(null);
  const firstOlder = useRef<number>(null);
  const changes = activity.data?.pages.flatMap((page) => page.changes);
  const count = changes?.length ?? 0;

  // The button that loaded older changes can be gone, so continue at the first.
  useEffect(() => {
    if (firstOlder.current !== null && count > firstOlder.current) {
      list.current?.children[firstOlder.current]?.querySelector("h3")?.focus();
      firstOlder.current = null;
    }
  }, [count]);

  if (activity.isPending) {
    return <output className="text-muted-foreground">Loading activity…</output>;
  }

  function tryAgain() {
    if (activity.error && isSessionError(activity.error)) {
      recheckSession();
    } else if (activity.isFetchNextPageError) {
      void activity.fetchNextPage();
    } else {
      void activity.refetch();
    }
  }

  return (
    <div className="space-y-4">
      {changes?.length === 0 && (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>No changes in the last 30 days</EmptyTitle>
            <EmptyDescription>
              Changes that agents make to your tags appear here.
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      )}
      {count > 0 && (
        <ul className="flex flex-col gap-3" ref={list}>
          {changes?.map((change) => (
            <ActivityItem
              change={change}
              key={change.id}
              sessionId={sessionId}
            />
          ))}
        </ul>
      )}
      {activity.isError && (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          Could not load your activity.
          <Button onClick={tryAgain} type="button" variant="outline">
            Try again
          </Button>
        </div>
      )}
      {activity.hasNextPage && !activity.isError && (
        <Button
          disabled={activity.isFetchingNextPage}
          onClick={() => {
            firstOlder.current = count;
            void activity.fetchNextPage();
          }}
          type="button"
          variant="outline"
        >
          {activity.isFetchingNextPage ? "Loading…" : "Show older changes"}
        </Button>
      )}
    </div>
  );
}

function ActivityItem({
  change,
  sessionId,
}: {
  change: AgentChange;
  sessionId: string;
}) {
  const queryClient = useQueryClient();
  const { queryKey } = activityQueryOptions(sessionId);
  const heading = useId();
  const details = useId();
  const outcome = useRef<HTMLOutputElement>(null);

  const undo = useMutation({
    ...undoChangeMutationOptions(),
    onSuccess: (result) => {
      if (result.status === "undone") {
        const { reversed, skipped } = result;

        queryClient.setQueryData(
          queryKey,
          (current) =>
            current && {
              ...current,
              pages: current.pages.map((page) => ({
                ...page,
                changes: page.changes.map((shown) =>
                  shown.id === change.id
                    ? { ...shown, undoneAt: new Date(), reversed, skipped }
                    : shown
                ),
              })),
            }
        );
        // The button is about to disappear.
        outcome.current?.focus();
        void queryClient.invalidateQueries({
          queryKey: userTagsQueryOptions().queryKey,
        });
        void queryClient.invalidateQueries({
          queryKey: starsListQueryOptions({}).queryKey,
        });
      }

      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => {
      if (isSessionError(error)) {
        recheckSession();
      }
    },
  });

  return (
    <Item className="bg-card items-start" render={<li />} variant="outline">
      <ItemContent className="min-w-0 basis-60 gap-2">
        <h3
          className="rounded-md font-medium wrap-anywhere outline-offset-4"
          id={heading}
          tabIndex={-1}
        >
          {describeChange(change)}
        </h3>
        <dl
          className="[&_dt]:text-muted-foreground grid gap-x-4 gap-y-1 sm:grid-cols-[auto_1fr]"
          id={details}
        >
          <dt>Agent</dt>
          <dd className="wrap-anywhere">{change.clientName}</dd>
          <dt>Connected</dt>
          <dd>
            <UtcTime precise value={change.connectedAt} />
          </dd>
          <dt>Changed</dt>
          <dd>
            <UtcTime value={change.changedAt} />
          </dd>
          {change.operation === "assign_tags" &&
            change.createdTags.length > 0 && (
              <>
                <dt>New tags</dt>
                <dd className="wrap-anywhere">
                  {nameTags(change.createdTags)}
                </dd>
              </>
            )}
          {change.operation === "rename_tag" &&
            change.repositories.count > 0 && (
              <>
                <dt>Repositories at approval</dt>
                <dd>{change.repositories.count}</dd>
              </>
            )}
          {change.undoneAt && (
            <>
              <dt>Undone</dt>
              <dd>
                <UtcTime value={change.undoneAt} />
              </dd>
            </>
          )}
          {change.reversed > 0 && (
            <>
              <dt>Reversed</dt>
              <dd>{assignments(change.reversed)}</dd>
            </>
          )}
          {change.skipped > 0 && (
            <>
              <dt>Skipped</dt>
              <dd>
                {assignments(change.skipped)}, {describeSkipped(change)}
              </dd>
            </>
          )}
          {change.keptTags.length > 0 && (
            <>
              <dt>Kept</dt>
              <dd className="wrap-anywhere">
                <KeptTags names={change.keptTags} />
              </dd>
            </>
          )}
        </dl>
        {hasMoreDetails(change) && (
          <ChangedRepositories
            changeId={change.id}
            heading={heading}
            sessionId={sessionId}
          />
        )}
        <output
          className="block rounded-md text-sm outline-offset-4 empty:sr-only"
          ref={outcome}
          tabIndex={-1}
        >
          {undo.data && describeOutcome(change, undo.data)}
        </output>
        {undo.error && (
          <p className="text-destructive text-sm" role="alert">
            {describeUndoError(undo.error)}
          </p>
        )}
      </ItemContent>
      {!change.undoneAt && (
        <ItemActions>
          <Button
            aria-describedby={`${heading} ${details}`}
            disabled={undo.isPending}
            focusableWhenDisabled
            onClick={() => {
              undo.mutate({ changeId: change.id, sessionId });
            }}
            type="button"
            variant="outline"
          >
            {undo.isPending ? "Undoing…" : "Undo"}
          </Button>
        </ItemActions>
      )}
    </Item>
  );
}

function KeptTags({ names }: { names: string[] }) {
  const [expanded, setExpanded] = useState(false);

  if (names.length <= shownNames) {
    return <>{nameTags(names)}, edited or still in use</>;
  }

  return (
    <div className="space-y-2">
      <p>Edited or still in use at undo</p>
      <Button
        aria-expanded={expanded}
        className="min-h-11"
        onClick={() => {
          setExpanded(!expanded);
        }}
        type="button"
        variant="outline"
      >
        {expanded ? "Hide kept tags" : `Show all ${names.length} kept tags`}
      </Button>
      {expanded && (
        <ul aria-label="Kept tags" className="divide-y text-sm">
          {names.map((name) => (
            <li key={name} className="py-2 wrap-anywhere">
              {name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
