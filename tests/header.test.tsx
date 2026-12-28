// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Header } from "#/shared/components/header.tsx";

function sourceLink() {
  const link = screen.getByRole("link", {
    name: "Hoshino source repository on GitHub",
  });

  expect(link.getAttribute("href")).toBe(
    "https://github.com/fellipeutaka/hoshino"
  );

  return link;
}

describe("shared header", () => {
  afterEach(cleanup);

  it("keeps the source link available while loading, when signed in and after sign-out", () => {
    const client = new QueryClient();

    const syncOptions = {
      mutationFn: () => {
        throw new Error("Unexpected sync");
      },
    };

    const { rerender } = render(
      <Header isPending syncOptions={syncOptions} />,
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={client}>{children}</QueryClientProvider>
        ),
      }
    );

    sourceLink().focus();

    rerender(
      <Header
        isPending={false}
        syncOptions={syncOptions}
        user={{ name: "Ada" }}
      />
    );

    expect(document.activeElement).toBe(sourceLink());

    rerender(<Header isPending={false} syncOptions={syncOptions} />);

    expect(document.activeElement).toBe(sourceLink());
  });
});
