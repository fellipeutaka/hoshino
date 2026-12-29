import { useInfiniteQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";

import { Button } from "#/components/ui/button.tsx";
import { recheckSession } from "#/features/auth/lib/session.ts";
import {
  changedRepositoriesQueryOptions,
  isSessionError,
} from "#/features/connections/queries.ts";

interface Props {
  changeId: string;
  sessionId: string;
}

export function ChangedRepositories({
  heading,
  ...props
}: Props & { heading: string }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="space-y-2">
      <Button
        aria-describedby={heading}
        aria-expanded={open}
        onClick={() => {
          setOpen(!open);
        }}
        type="button"
        variant="outline"
      >
        {open ? "Hide repositories" : "Show repositories"}
      </Button>
      {open && <RepositoryList {...props} />}
    </div>
  );
}

function RepositoryList({ changeId, sessionId }: Props) {
  const query = useInfiniteQuery(
    changedRepositoriesQueryOptions(sessionId, changeId)
  );

  const list = useRef<HTMLUListElement>(null);
  const start = useRef<number | null>(null);

  const repositories =
    query.data?.pages.flatMap((page) => page.repositories) ?? [];

  useEffect(() => {
    if (start.current !== null && repositories.length > start.current) {
      list.current
        ?.querySelector<HTMLElement>(`li:nth-child(${start.current + 1})`)
        ?.focus();
      start.current = null;
    }
  }, [repositories.length]);

  function loadMore() {
    start.current = repositories.length;
    void query.fetchNextPage();
  }

  function retry() {
    if (query.error && isSessionError(query.error)) {
      recheckSession();
    } else if (query.isFetchNextPageError) {
      loadMore();
    } else {
      void query.refetch();
    }
  }

  if (query.isPending) {
    return <output className="block">Loading repositories…</output>;
  }

  return (
    <>
      <ul
        ref={list}
        aria-label="Changed repositories"
        className="divide-y text-sm"
      >
        {repositories.map(({ id, fullName, tags }) => (
          <li
            key={id}
            className="rounded-sm py-2 wrap-anywhere outline-offset-2"
            tabIndex={-1}
          >
            <span className="block font-medium">{fullName}</span>
            {tags.map((name) => `“${name}”`).join(", ")}
          </li>
        ))}
      </ul>
      {query.isError && (
        <div role="alert">
          Could not load repositories.{" "}
          <Button onClick={retry} type="button" variant="outline">
            Try again
          </Button>
        </div>
      )}
      {!query.isError && repositories.length === 0 && (
        <output>This change is no longer available.</output>
      )}
      {query.hasNextPage && !query.isError && (
        <Button
          disabled={query.isFetchingNextPage}
          onClick={loadMore}
          type="button"
          variant="outline"
        >
          {query.isFetchingNextPage ? "Loading…" : "Show more repositories"}
        </Button>
      )}
    </>
  );
}
