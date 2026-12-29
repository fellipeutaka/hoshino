import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { render } from "@testing-library/react";
import type { RenderOptions } from "@testing-library/react";
import { createElement } from "react";
import type { ComponentType } from "react";

export function renderRoute(
  path: string,
  route: { options: { component?: ComponentType } },
  options?: RenderOptions
) {
  if (!route.options.component) {
    throw new Error(`Missing route component for ${path}`);
  }

  const router = createRouter({
    routeTree: createRootRoute(),
    history: createMemoryHistory({ initialEntries: [path] }),
  });

  render(
    <RouterContextProvider router={router}>
      {createElement(route.options.component)}
    </RouterContextProvider>,
    options
  );
}
