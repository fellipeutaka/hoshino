import { createIsomorphicFn } from "@tanstack/react-start";

import { env } from "#/config/env.ts";

export const publicOrigin = createIsomorphicFn()
  .server(() => new URL(env.BETTER_AUTH_URL).origin)
  .client(() => {
    // A loader refresh can run on an alias of the server-rendered page.
    const canonical = document.head.querySelector<HTMLLinkElement>(
      'link[rel="canonical"]'
    );

    return new URL(canonical?.href ?? window.location.href).origin;
  });

interface PublicPage {
  path: "/" | "/privacy";
  title: string;
  description: string;
}

export function pageMetadata(
  origin: string | undefined,
  { path, title, description }: PublicPage
) {
  if (!origin) {
    return { meta: [{ title }] };
  }

  const url = new URL(path, origin).href;
  const image = `${origin}/social-preview.png`;

  const alt =
    "Hoshino’s white comet and wordmark above “Filter your GitHub stars by owner + language + type” on a dark background.";

  return {
    links: [{ rel: "canonical", href: url }],
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:url", content: url },
      { property: "og:image", content: image },
      { property: "og:image:width", content: "1200" },
      { property: "og:image:height", content: "630" },
      { property: "og:image:alt", content: alt },
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      { name: "twitter:image", content: image },
      { name: "twitter:image:alt", content: alt },
    ],
  };
}
