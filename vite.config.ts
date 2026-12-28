import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { devtools } from "@tanstack/devtools-vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const analyticsToken = process.env.HOSHINO_ANALYTICS_TOKEN;

const config = defineConfig({
  define: {
    "import.meta.env.HOSHINO_ANALYTICS_TOKEN": JSON.stringify(
      process.env.HOSHINO_CUSTOM_DOMAIN === "1" &&
        analyticsToken &&
        /^[a-f0-9]{32}$/u.test(analyticsToken)
        ? analyticsToken
        : null
    ),
  },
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
