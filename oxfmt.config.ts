import { defineConfig } from "oxfmt";
import ultracite from "ultracite/oxfmt";

export default defineConfig({
  ...ultracite,
  sortTailwindcss: { functions: ["cva", "cx", "cn"] },

  ignorePatterns: [
    ...(ultracite.ignorePatterns ?? []),
    "**/.agents/**",
    "**/.claude/**",
    "**/.opencode/**",
    "**/drizzle/**",
  ],
});
