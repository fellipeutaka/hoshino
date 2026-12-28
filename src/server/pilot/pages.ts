/* oxlint-disable no-await-in-loop, react-doctor/async-await-in-loop -- GitHub recommends sequential requests. */
import { z } from "zod";

import { fail, PilotError } from "./storage.ts";

export type Get = (path: string, init?: RequestInit) => Promise<Response>;

function pageNumber(href: string, endpoint: string) {
  const url = new URL(href);
  const params = url.searchParams;
  const page = params.get("page");

  if (
    url.origin !== "https://api.github.com" ||
    url.pathname !== endpoint ||
    url.username ||
    url.password ||
    url.hash ||
    params.size !== 2 ||
    params.get("per_page") !== "100" ||
    !page ||
    !/^[1-9]\d*$/u.test(page)
  ) {
    fail(502, "Unexpected pagination URL.");
  }

  return Number(page);
}

function pagination(link: string | null, endpoint: string, current: number) {
  if (link === null) {
    return { more: false, last: undefined };
  }

  const seen = new Map<string, number>();

  for (const value of link.split(",")) {
    const match =
      /^<(?<href>[^>]+)>;\s*rel="(?<rel>next|prev|first|last)"$/u.exec(
        value.trim()
      );

    if (!match?.groups) {
      fail(502, "Malformed pagination link.");
    }

    const { href, rel } = match.groups;
    const page = pageNumber(href, endpoint);

    if (
      seen.has(rel) ||
      (rel === "prev" && page !== current - 1) ||
      (rel === "first" && page !== 1) ||
      (rel === "next" && (page !== current + 1 || current >= 100))
    ) {
      fail(502, "Unexpected pagination link.");
    }

    seen.set(rel, page);
  }

  return { more: seen.has("next"), last: seen.get("last") };
}

export async function* pages(get: Get, endpoint: string) {
  const accept = endpoint.endsWith("/starred")
    ? "application/vnd.github.star+json"
    : "application/vnd.github+json";

  let last: number | undefined;

  for (let page = 1; ; page += 1) {
    const path = `${endpoint}?per_page=100${page === 1 ? "" : `&page=${page}`}`;
    const response = await get(path, { headers: { accept } });

    if (!response.ok) {
      yield response;

      return;
    }

    const links = pagination(response.headers.get("link"), endpoint, page);
    last ??= links.last;

    if (
      last !== undefined &&
      (last < page ||
        (links.more ? last === page : last > page) ||
        (links.last !== undefined && links.last !== last))
    ) {
      fail(502, "Incomplete pagination.");
    }

    yield response;

    if (!links.more) {
      return;
    }
  }
}

const enrichment = z.object({
  data: z.object({
    nodes: z.array(
      z
        .object({
          id: z.string(),
          hasSponsorshipsEnabled: z.boolean().nullish(),
        })
        .nullable()
    ),
  }),
});

export async function sponsors(get: Get, nodes: string[]) {
  const flags = new Map<string, boolean>();

  for (let i = 0; i < nodes.length; i += 100) {
    const ids = nodes.slice(i, i + 100);

    try {
      const reply = await get("/graphql", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          query:
            "query ($ids: [ID!]!) { nodes(ids:$ids) { ... on Repository { id hasSponsorshipsEnabled } } }",
          variables: { ids },
        }),
      });

      if (reply.ok) {
        for (const node of enrichment.parse(await reply.json()).data.nodes) {
          if (
            node &&
            node.hasSponsorshipsEnabled !== null &&
            node.hasSponsorshipsEnabled !== undefined
          ) {
            flags.set(node.id, node.hasSponsorshipsEnabled);
          }
        }
      }
    } catch (error) {
      if (error instanceof PilotError) {
        throw error;
      }
      // Missing enrichment never discards verified REST rows.
    }
  }

  return flags;
}
