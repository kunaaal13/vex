/**
 * Builds the desktop app's renderer into `web`, the static files the Worker serves.
 *
 * There is one product UI in this repository and this does not fork it: the same Vite config, the
 * same components, the same routes the Electron window loads, pointed at a second output
 * directory. The page finds its API on its own origin either way, so nothing in the renderer knows
 * which host it is running on.
 *
 * The `_headers` file beside the output is what makes those files cacheable: every name under
 * `assets/` carries a content hash, so it can be held for a year, while fixed paths can revalidate.
 * Without it every chunk is re-checked on every load.
 */
import { writeFile } from "node:fs/promises"
import { join } from "node:path"

import { build } from "vite"

const api = join(import.meta.dirname, "..")
const web = join(api, "web")

await build({
  configFile: join(api, "..", "desktop", "vite.config.ts"),
  build: { outDir: web, emptyOutDir: true },
})

await writeFile(
  join(web, "_headers"),
  `# Content-hashed, so a name never means different bytes.
/assets/*
  Cache-Control: public, max-age=31536000, immutable

/favicon.svg
  Cache-Control: public, max-age=86400

/theme-boot.js
  Cache-Control: public, max-age=0, must-revalidate

/manifest.webmanifest
  Content-Type: application/manifest+json; charset=utf-8
  Cache-Control: public, max-age=0, must-revalidate

/sw.js
  Content-Type: application/javascript; charset=utf-8
  Cache-Control: public, max-age=0, must-revalidate
`,
)
