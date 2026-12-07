// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { loadEnv } from "vite";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { attachLocalWebSocketServer } from "./src/lib/ws/dev-hub.server";

export default defineConfig({
  vite: {
    plugins: [
      {
        name: "load-server-database-url",
        config(_, { mode }) {
          const env = loadEnv(mode, process.cwd(), "");
          if (env["DATABASE_URL"] && !process.env["DATABASE_URL"]) {
            process.env["DATABASE_URL"] = env["DATABASE_URL"];
          }
          if (env["NEON_DATABASE_URL"] && !process.env["NEON_DATABASE_URL"]) {
            process.env["NEON_DATABASE_URL"] = env["NEON_DATABASE_URL"];
          }
        },
      },
      {
        name: "pife-poker-dev-websocket",
        apply: "serve",
        configureServer(server) {
          if (!server.httpServer) return;
          void attachLocalWebSocketServer(server.httpServer);
        },
      },
    ],
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
