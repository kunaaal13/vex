import { join } from "node:path"

import tailwindcss from "@tailwindcss/vite"
import { tanstackRouter } from "@tanstack/router-plugin/vite"
import { isInteger } from "@vex/core/utils/guards"
import viteReact from "@vitejs/plugin-react"
import { defineConfig, type Plugin } from "vite"

import { launchProof } from "./src/main/window/launch-proof"
import { LAUNCH_CHALLENGE_HEADER, LAUNCH_PROOF_HEADER } from "./src/main/window/urls"

const renderer = join(import.meta.dirname, "src/renderer")

/** The address it binds, as a literal: a host name could be resolved to another one by Chromium. */
const host = "127.0.0.1"

/** The port it binds, from the launcher, or the one a plain `vite dev` gets. */
const requested = Number(process.env["VEX_RENDERER_PORT"])
const port = isInteger(requested) && requested > 0 && requested <= 65_535 ? requested : 5173

/**
 * Answers each request that carries a challenge with the launch key's proof, so the app can tell
 * its own dev server from a server that takes the port later. The key itself never leaves this
 * process, and a proof is only good for the challenge that asked for it.
 */
const key = process.env["VEX_LAUNCH_KEY"]

function launchProof(): Plugin {
  return {
    name: "vex-launch-proof",
    // One port for the page and for its socket, or the launch is refused: split listeners mean a
    // launch that loads the page and then fails hot reload, or the reverse. `--port` cannot move
    // one without the other.
    configResolved(config) {
      const socket = config.server.ws

      if (config.server.port !== port || (socket && socket.port !== port)) {
        throw new Error(
          `Vex's dev server must serve the page and its hot reload on one port: asked for ${config.server.port} and ${socket?.port}, configured for ${port}. Start it with bun run desktop.`,
        )
      }
    },
    configureServer(server) {
      if (!key) return

      server.middlewares.use((request, response, next) => {
        const challenge = request.headers[LAUNCH_CHALLENGE_HEADER]
        const asked = Array.isArray(challenge) ? challenge[0] : challenge

        if (asked)
          response.setHeader(
            LAUNCH_PROOF_HEADER,
            createHmac("sha256", key).update(asked).digest("hex"),
          )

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
    launchProof(),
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
