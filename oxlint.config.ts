import { defineConfig } from "oxlint";
import core from "ultracite/oxlint/core";
import react from "ultracite/oxlint/react";
import tanstack from "ultracite/oxlint/tanstack";
import vitest from "ultracite/oxlint/vitest";

export default defineConfig({
  extends: [core, react, vitest, tanstack],
  ignorePatterns: [...(core.ignorePatterns ?? []), "**/drizzle"],
  rules: {
    "sort-keys": "off",
    "no-use-before-define": [
      "error",
      {
        functions: false,
      },
    ],
    "func-style": ["error", "declaration"],
  },
});
