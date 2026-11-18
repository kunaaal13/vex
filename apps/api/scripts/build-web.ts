/**
 * Builds the desktop app's renderer into `apps/api/web`, the static files the Worker serves.
 *
 * There is one product UI in this repository and this does not fork it: the same Vite config, the
 * same components, and the same routes the Electron window loads, pointed at a second output
 * directory. The page finds its API at its own origin either way, so nothing in the renderer knows
 * which host it is running on.
 */
import { join } from "node:path"

import { build } from "vite"

const api = join(import.meta.dirname, "..")

await build({
  configFile: join(api, "..", "desktop", "vite.config.ts"),
  build: { outDir: join(api, "web"), emptyOutDir: true },
})
