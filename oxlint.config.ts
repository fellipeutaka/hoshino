import { defineConfig } from "oxlint";
import antiSlop from "ultracite/oxlint/anti-slop";
import core from "ultracite/oxlint/core";
import { jsPluginSettings, selectJsPlugins } from "ultracite/oxlint/js-plugins";
import react from "ultracite/oxlint/react";
import tanstack from "ultracite/oxlint/tanstack";
import tanstackJsPlugins from "ultracite/oxlint/tanstack/js-plugins";
import vitest from "ultracite/oxlint/vitest";

export default defineConfig({
  extends: [
    core,
    react,
    tanstack,
    vitest,
    tanstackJsPlugins,
    antiSlop,
    selectJsPlugins(["react-doctor"]),
  ],
  ignorePatterns: core.ignorePatterns,
  settings: jsPluginSettings,
  overrides: [
    {
      // shadcn-dream gives each wrapper its own public Props interface.
      files: ["src/components/ui/*.tsx"],
      rules: {
        "typescript/no-empty-interface": [
          "error",
          { allowSingleExtends: true },
        ],
        "typescript/no-empty-object-type": [
          "error",
          { allowInterfaces: "with-single-extends" },
        ],
      },
    },
  ],
  rules: {
    "sort-keys": "off",
    "no-use-before-define": [
      "error",
      {
        functions: false,
      },
    ],

    "func-style": ["error", "declaration", { allowArrowFunctions: true }],
    "react/function-component-definition": [
      "error",
      {
        namedComponents: "function-declaration",
      },
    ],

    "typescript/strict-boolean-expressions": "off",
  },
  options: {
    typeAware: true,
    typeCheck: true,
    reportUnusedDisableDirectives: "error",
  },
});
