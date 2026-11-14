/**
 * The desktop app's page (`src/renderer`): a single-page React app built into `dist/renderer` and
 * served by the main process from `app://vex`. In development the main process passes
 * `app://` requests through to this dev server.
 */
import { join } from "node:path"

import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const renderer = join(import.meta.dirname, "src/renderer")

/** The dev server's port; `scripts/dev.ts` points the app at it. */
export const RENDERER_DEV_PORT = 5173

export default defineConfig({
  root: renderer,
  base: "/",
  resolve: { tsconfigPaths: true, dedupe: ["react", "react-dom"] },
  // The page runs at app://vex, so hot reload names its socket's host outright.
  server: {
    port: RENDERER_DEV_PORT,
    strictPort: true,
    hmr: { protocol: "ws", host: "localhost", port: RENDERER_DEV_PORT },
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
      "ogl",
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
