/**
 * Bundles the desktop app into `dist/`: `main.js` (ESM, the main process, with every workspace
 * package inlined), `preload.cjs` (CommonJS, since sandboxed preloads cannot load ES modules) and
 * `renderer/` (the page, built by Vite). `KRIYABOT_URL` at build time becomes the app's default
 * Kriya address. `--no-renderer` skips the page (development serves it from Vite).
 */
import { copyFileSync, mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"

import { z } from "zod"

const root = join(import.meta.dir, "..")
const dist = join(root, "dist")
const manifest = z
  .object({ version: z.string() })
  .parse(await Bun.file(join(root, "package.json")).json())

/** Values baked into both bundles; an unset URL leaves the development default. */
const define: Record<string, string> = {
  "process.env.KRIYABOT_DESKTOP_VERSION": JSON.stringify(manifest.version),
}

if (Bun.env.KRIYABOT_URL) {
  define["process.env.KRIYABOT_BAKED_URL"] = JSON.stringify(new URL(Bun.env.KRIYABOT_URL).origin)
}

rmSync(dist, { recursive: true, force: true })
mkdirSync(dist, { recursive: true })

const builds = await Promise.all([
  Bun.build({
    entrypoints: [join(root, "src/main/main.ts")],
    outdir: dist,
    naming: "main.js",
    target: "node",
    format: "esm",
    external: ["electron"],
    define,
    sourcemap: "linked",
  }),
  Bun.build({
    entrypoints: [join(root, "src/preload/preload.ts")],
    outdir: dist,
    naming: "preload.cjs",
    target: "node",
    format: "cjs",
    external: ["electron"],
    define,
  }),
])

for (const build of builds) {
  if (build.success) continue

  for (const message of build.logs) console.error(message)

  process.exit(1)
}

copyFileSync(join(root, "build/icon.png"), join(dist, "icon.png"))

if (!Bun.argv.includes("--no-renderer")) {
  await Bun.$`bunx vite build --logLevel warn`.cwd(root)
}

console.log(`Built ${dist}`)
