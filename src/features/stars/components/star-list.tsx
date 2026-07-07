import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { starsListQueryOptions } from "#/features/stars/queries.ts";

export function StarList() {
  const [search, setSearch] = useState("");
  const [ownerLogin, setOwnerLogin] = useState("");

  // Unfiltered list used to derive distinct owner options (so options don't
  // disappear while a filter is active).
  const allQuery = useQuery(starsListQueryOptions({}));
  const owners = useMemo((): string[] => {
    if (!allQuery.data) {
      return [];
    }
    return [...new Set(allQuery.data.map((s) => s.ownerLogin))].toSorted();
  }, [allQuery.data]);

  const query = useQuery(
    starsListQueryOptions({
      search: search || undefined,
      ownerLogin: ownerLogin || undefined,
    })
  );

  return (
    <div>
      <input
        onChange={(event) => setSearch(event.target.value)}
        placeholder="Search starred repos…"
        type="search"
        value={search}
      />
      {/* FR-004: owner/org filter */}
      <select
        aria-label="Filter by owner or organization"
        onChange={(event) => setOwnerLogin(event.target.value)}
        value={ownerLogin}
      >
        <option value="">All owners</option>
        {owners.map((owner) => (
          <option key={owner} value={owner}>
            {owner}
          </option>
        ))}
      </select>
      {query.isPending && <p>Loading…</p>}
      {query.isError && <p role="alert">{query.error.message}</p>}
      {query.data && (
        <ul>
          {query.data.map((star) => (
            <li key={star.id}>
              <a href={star.htmlUrl} rel="noreferrer" target="_blank">
                {star.fullName}
              </a>
              {star.description && <p>{star.description}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
