/**
 * Bundles the desktop app into `dist/`: `main.js` (ESM, the main process, with every workspace
 * package inlined), `preload.cjs` (CommonJS, since sandboxed preloads cannot load ES modules) and
 * `renderer/` (the page, built by Vite). `VEX_URL` at build time becomes the app's default
 * Vex address. `--no-renderer` skips the page (development serves it from Vite). On macOS it also
 * compiles the optional window blur and Dock hover addons; without Xcode's tools the window uses
 * Apple's vibrancy and the Dock icon remains still. The light and dark orb icons
 * (`build/app-icons`) are copied to `dist/app-icons`.
 */
import { cpSync, mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"

import { z } from "zod"

const root = join(import.meta.dir, "..")
const dist = join(root, "dist")

const manifest = z
  .object({ version: z.string() })
  .parse(await Bun.file(join(root, "package.json")).json())

/** Values baked into both bundles; an unset URL leaves the development default. */
const baked = new Map([["process.env.VEX_DESKTOP_VERSION", JSON.stringify(manifest.version)]])

// `KRIYABOT_URL` is still read: existing `.env` files and CI secrets set it.
const appUrl = Bun.env.VEX_URL ?? Bun.env.KRIYABOT_URL

if (appUrl) {
  baked.set("process.env.VEX_BAKED_URL", JSON.stringify(new URL(appUrl).origin))
}

const define = Object.fromEntries(baked)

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

/** Builds the blur addon for both Mac architectures; a failed build only logs, never fails. */
async function buildWindowBlur() {
  if (process.platform !== "darwin") return

  const source = join(root, "native", "window-blur.m")
  const output = join(dist, "window-blur.node")
  // Node-API symbols resolve against Electron when the addon loads (`-undefined dynamic_lookup`).
  const built =
    await Bun.$`xcrun clang -x objective-c -fobjc-arc -O2 -Wall -Wextra -Werror -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 -bundle -undefined dynamic_lookup -framework AppKit ${source} -o ${output}`
      .quiet()
      .nothrow()

  if (built.exitCode !== 0) {
    console.warn(
      `Window blur addon not built (vibrancy is used instead):\n${built.stderr.toString()}`,
    )

    return
  }

  // An unsigned bundle will not load on Apple silicon: sign it ad hoc (packaging re-signs it).
  await Bun.$`codesign --force --sign - ${output}`.quiet().nothrow()
}

await buildWindowBlur()

/** Builds the optional Dock hover observer for macOS. */
async function buildDockHover() {
  if (process.platform !== "darwin") return

  const source = join(root, "native", "dock-hover.m")
  const output = join(dist, "dock-hover.node")
  const built =
    await Bun.$`xcrun clang -x objective-c -fobjc-arc -O2 -Wall -Wextra -Werror -arch arm64 -arch x86_64 -mmacosx-version-min=12.0 -bundle -undefined dynamic_lookup -framework AppKit -framework ApplicationServices ${source} -o ${output}`
      .quiet()
      .nothrow()

  if (built.exitCode !== 0) {
    console.warn(`Dock hover addon not built:\n${built.stderr.toString()}`)

    return
  }

  await Bun.$`codesign --force --sign - ${output}`.quiet().nothrow()
}

await buildDockHover()

// The light and dark app icons, loaded by `main/app-icon.ts`.
cpSync(join(root, "build", "app-icons"), join(dist, "app-icons"), { recursive: true })

if (process.platform === "win32") {
  cpSync(join(root, "build", "windows"), join(dist, "windows"), { recursive: true })
}

if (!Bun.argv.includes("--no-renderer")) {
  await Bun.$`bunx vite build --logLevel warn`.cwd(root)
}

console.log(`Built ${dist}`)
