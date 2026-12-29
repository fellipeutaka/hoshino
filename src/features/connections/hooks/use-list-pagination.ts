import type { UseInfiniteQueryResult } from "@tanstack/react-query";
import { useEffect, useRef } from "react";

import { recheckSession } from "#/features/auth/lib/session.ts";
import { isSessionError } from "#/features/connections/queries.ts";

type PageQuery = Pick<
  UseInfiniteQueryResult,
  "error" | "fetchNextPage" | "isFetchNextPageError" | "refetch"
>;

export function useListPagination(
  query: PageQuery,
  count: number,
  focusTarget: "li" | "h3"
) {
  const list = useRef<HTMLUListElement>(null);
  const firstNew = useRef<number>(null);

  // The load button can disappear on the last page. Continue at the first new item.
  useEffect(() => {
    if (firstNew.current !== null && count > firstNew.current) {
      const item = list.current?.children[firstNew.current];
      const target = focusTarget === "li" ? item : item?.querySelector("h3");

      if (target instanceof HTMLElement) {
        target.focus();
      }

      firstNew.current = null;
    }
  }, [count, focusTarget]);

  function loadMore() {
    firstNew.current = count;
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

  return { list, loadMore, retry };
}
