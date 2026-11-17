import { join } from "node:path"

import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import { isInteger } from "@vex/core/utils/guards"
import viteReact from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

import { LAUNCH_TAG_HEADER } from "./src/main/window/urls"

const renderer = join(import.meta.dirname, "src/renderer")

/** The address it binds, as a literal: a host name could be resolved to another one by Chromium. */
const host = "127.0.0.1"

/** The port it binds, from the launcher, or the one a plain `vite dev` gets. */
const requested = Number(process.env["VEX_RENDERER_PORT"])
const port = isInteger(requested) && requested > 0 && requested <= 65_535 ? requested : 5173

/**
 * Tags every response with the value this launch was given, so the app can tell its own dev server
 * from a stranger that answers on the same port later. A server run by hand is untagged.
 */
const tag = process.env["VEX_LAUNCH_TAG"]

function launchTag(): Plugin {
  return {
    name: "vex-launch-tag",
    configureServer(server) {
      if (!tag) return

      server.middlewares.use((_request, response, next) => {
        response.setHeader(LAUNCH_TAG_HEADER, tag)
        next()
      })
    },
  }
}

export default defineConfig({
  root: renderer,
  base: "/",
  resolve: { tsconfigPaths: true, dedupe: ["react", "react-dom"] },
  // The socket takes the server's own address and port: one of its own would leave Vite
  // listening twice, and that socket-only listener answers every page request with 426. A port
  // another launch took between the probe and this bind fails the launch instead, via strictPort.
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
    launchTag(),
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
