import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const config = defineConfig({
  // The Worker ships as a single unit, including dynamically imported server helpers.
  environments: {
    ssr: { build: { rolldownOptions: { output: { codeSplitting: false } } } },
  },
  plugins: [
    devtools(),
    cloudflare({ viteEnvironment: { name: "ssr" } }),
    tailwindcss(),
    tanstackStart(),
    viteReact({
      compiler: true,
    }),
  ],
  resolve: { tsconfigPaths: true },
});

export default config;
