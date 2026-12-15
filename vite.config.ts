import { execSync } from "node:child_process";
import { defineConfig } from "vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { serviceWorker } from "./scripts/vite/serviceWorker.ts";
import { emptySprites } from "./scripts/vite/emptySprites.ts";

const appVersion = (() => {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  } catch {
    return "dev";
  }
})();

export default defineConfig({
  define: { "import.meta.env.VITE_APP_VERSION": JSON.stringify(appVersion) },
  server: {
    port: 3000,
    host: true,
  },
  base: "/",
  // Maps are built for the AppSignal upload, then deleted before deploy.
  build: { sourcemap: process.env.VITE_API_MODE === "real" ? "hidden" : false },
  resolve: { tsconfigPaths: true },
  // tanstackRouter must precede viteReact so generated routes are transformed.
  plugins: [
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      routesDirectory: "src/client/routes",
      generatedRouteTree: "src/client/routeTree.gen.ts",
      // __tests__ folders aren't routes; without this the plugin warns on every test file.
      routeFileIgnorePattern: "__tests__",
    }),
    viteReact(),
    tailwindcss(),
    emptySprites(),
    serviceWorker(),
  ],
});
