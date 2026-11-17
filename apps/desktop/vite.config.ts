/**
 * The desktop app's page (`src/renderer`): a single-page React app built into `dist/renderer` and
 * served by the main process from `app://vex`. In development the main process passes
 * `app://` requests through to this dev server.
 */
import { join } from "node:path"

import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import { isInteger } from "@vex/core/utils/guards"
import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const renderer = join(import.meta.dirname, "src/renderer")

/**
 * The dev server's port and its hot-reload socket's. The page runs at `app://vex`, which has no
 * port of its own, so the socket's port is always named outright. `scripts/dev.ts` picks a free
 * port per launch and passes it here, so two launches can never collide on one.
 */
const requested = Number(process.env["VEX_RENDERER_PORT"])
const port = isInteger(requested) && requested > 0 && requested <= 65_535 ? requested : 5173

/** The address it binds, as a literal: a host name could be resolved to another one by Chromium. */
const host = "127.0.0.1"

export default defineConfig({
  root: renderer,
  base: "/",
  resolve: { tsconfigPaths: true, dedupe: ["react", "react-dom"] },
  // The socket takes the server's own address and port: one of its own would leave Vite
  // listening twice, and that socket-only listener answers every page request with 426.
  server: {
    host,
    port,
    strictPort: true,
    ws: { protocol: "ws", host, port },
  },
  build: { outDir: join(import.meta.dirname, "dist/renderer"), emptyOutDir: true },
  // Bundled up front: found mid-session, Vite re-bundles and the page loads two copies of React.
  optimizeDeps: {
    include: [
      "lexical",
      "@lexical/react/LexicalComposer",
      "@lexical/react/LexicalComposerContext",
      "@lexical/react/LexicalContentEditable",
      "@lexical/react/LexicalEditorRefPlugin",
      "@lexical/react/LexicalErrorBoundary",
      "@lexical/react/LexicalHistoryPlugin",
      "@lexical/react/LexicalOnChangePlugin",
      "@lexical/react/LexicalPlainTextPlugin",
      "@lexical/react/LexicalTypeaheadMenuPlugin",
      // The effects layer: all three import React, so finding one mid-session re-bundles and the
      // page loads two copies of it.
      "metal-fx",
      "thinking-orbs",
    ],
  },
  plugins: [
    tanstackRouter({
      target: "react",
      autoCodeSplitting: true,
      routesDirectory: join(renderer, "routes"),
      generatedRouteTree: join(renderer, "routeTree.gen.ts"),
    }),
    tailwindcss(),
    viteReact(),
  ],
})
