/**
 * Runs the desktop app against the local API: builds the main process and preload, starts the
 * page's Vite dev server (hot reload), makes sure Electron's binary is downloaded (Bun skips its
 * install script), then starts Electron. Start the API (`bun run dev`) first. `VEX_URL`
 * points it at another Vex.
 *
 * On macOS it runs a renamed copy of Electron.app ("Vex Dev", with Vex's icon), since the
 * menu bar and Dock take the app's name and icon from its bundle, not from the running code.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { createServer } from "node:net"
import { dirname, join } from "node:path"

import { z } from "zod"

const root = join(import.meta.dir, "..")
const require = createRequire(join(root, "package.json"))
const electronDir = dirname(require.resolve("electron/package.json"))

const electronVersion = z
  .object({ version: z.string() })
  .parse(require("electron/package.json")).version

/** Builds `Contents/Resources/electron.icns` for the dev bundle from `build/icon.png`. */
async function writeIcon(app: string): Promise<void> {
  const iconset = join(root, ".electron", "icon.iconset")

  rmSync(iconset, { recursive: true, force: true })
  mkdirSync(iconset, { recursive: true })

  for (const size of [16, 32, 128, 256, 512]) {
    const source = join(root, "build", "icon.png")

    await Bun.$`sips -z ${size} ${size} ${source} --out ${join(iconset, `icon_${size}x${size}.png`)}`.quiet()
    await Bun.$`sips -z ${size * 2} ${size * 2} ${source} --out ${join(iconset, `icon_${size}x${size}@2x.png`)}`.quiet()
  }

  await Bun.$`iconutil -c icns ${iconset} -o ${join(app, "Contents", "Resources", "electron.icns")}`
  rmSync(iconset, { recursive: true, force: true })
}

/** Adds the system-managed icon on macOS when Xcode's asset tool is available. */
async function writeAdaptiveIcon(app: string): Promise<void> {
  const resources = join(app, "Contents", "Resources")
  const plist = join(app, "Contents", "Info.plist")
  const partialPlist = join(root, ".electron", "icon-info.plist")
  const icon = join(root, "build", "vex.icon")
  const result =
    await Bun.$`xcrun actool ${icon} --compile ${resources} --output-format human-readable-text --app-icon vex --include-all-app-icons --target-device mac --minimum-deployment-target 26.0 --platform macosx --output-partial-info-plist ${partialPlist}`
      .quiet()
      .nothrow()

  if (result.exitCode !== 0) {
    console.warn("Could not build the adaptive dev icon; using the standard icon.")

    return
  }

  await Bun.$`/usr/libexec/PlistBuddy -c ${"Add :CFBundleIconName string vex"} ${plist}`
  rmSync(partialPlist, { force: true })
}

/** The dev bundle's executable, made once per Electron version (an APFS clone, so it is cheap). */
async function macDevBundle(): Promise<string> {
  const app = join(root, ".electron", "Vex Dev.app")
  const stamp = join(root, ".electron", "version")
  // Bumped when the bundle's setup changes, so existing dev bundles are made again.
  const version = `${electronVersion}+vex-orb-icon`
  // A renamed bundle (or one deleted by hand) is made again even when the stamp matches.
  const fresh = existsSync(app) && existsSync(stamp) && readFileSync(stamp, "utf8") === version

  if (!fresh) {
    console.log("Preparing Vex Dev.app…")
    rmSync(join(root, ".electron"), { recursive: true, force: true })
    mkdirSync(join(root, ".electron"), { recursive: true })
    await Bun.$`cp -Rc ${join(electronDir, "dist", "Electron.app")} ${app}`

    const plist = join(app, "Contents", "Info.plist")

    for (const [key, value] of [
      ["CFBundleName", "Vex Dev"],
      ["CFBundleDisplayName", "Vex Dev"],
      ["CFBundleIdentifier", "dev.vex.desktop.dev"],
    ]) {
      await Bun.$`/usr/libexec/PlistBuddy -c ${`Set :${key} ${value}`} ${plist}`
    }

    // macOS hands an app only the URL schemes its Info.plist declares (`vex://` and the older
    // `kriyabot://` links).
    for (const command of [
      "Add :CFBundleURLTypes array",
      "Add :CFBundleURLTypes:0 dict",
      "Add :CFBundleURLTypes:0:CFBundleURLName string Vex Dev",
      "Add :CFBundleURLTypes:0:CFBundleURLSchemes array",
      "Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string vex",
      "Add :CFBundleURLTypes:0:CFBundleURLSchemes:1 string kriyabot",
    ]) {
      await Bun.$`/usr/libexec/PlistBuddy -c ${command} ${plist}`
    }

    await writeIcon(app)
    await writeAdaptiveIcon(app)
    // Editing the bundle breaks Electron's ad-hoc signature; macOS will not start it unsigned.
    await Bun.$`codesign --force --deep --sign - ${app}`.quiet()
    writeFileSync(stamp, version)
  }

  return join(app, "Contents", "MacOS", "Electron")
}

if (!existsSync(join(electronDir, "path.txt"))) {
  console.log("Downloading Electron…")
  await Bun.$`node ${join(electronDir, "install.js")}`
}

await Bun.$`bun ${join(import.meta.dir, "build.ts")} --no-renderer`

/** The port the page's dev server prefers; `vite.config.ts` defaults to the same one. */
const PREFERRED_PORT = 5173

/** Whether nothing is listening on `port` at `host`, so the dev server could take it. */
function canBind(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer()

    probe.once("error", () => resolve(false))
    probe.once("listening", () => probe.close(() => resolve(true)))
    probe.listen(port, host)
  })
}

/** Whether nothing is listening on `port` at localhost over IPv4 or IPv6, which is where it looks. */
async function isFree(port: number): Promise<boolean> {
  const families = await Promise.all([canBind(port, "127.0.0.1"), canBind(port, "::1")])

  return families.every(Boolean)
}

/** A port the page's dev server can have to itself. */
async function freePort(preferred: number): Promise<number> {
  for (let port = preferred; port < preferred + 20; port += 1) {
    const free = await isFree(port)

    if (free) return port
  }

  throw new Error(`No port between ${preferred} and ${preferred + 19} is free for the dev server.`)
}

/** Whether Vite is serving the page itself, rather than something else answering on its port. */
async function servingPage(rendererUrl: string): Promise<boolean> {
  const response = await fetch(rendererUrl).catch(() => null)
  const type = response?.headers.get("Content-Type") ?? ""

  return type.includes("text/html")
}

/**
 * The page's dev server. Its port is picked per launch rather than fixed, so a second worktree, a
 * second thread or a leftover server can never answer the app in its place: the window shows
 * whatever is on that port, so a foreign answer is drawn in it as the page.
 */
const PORT = await freePort(PREFERRED_PORT)
const RENDERER_URL = `http://localhost:${PORT}`

const vite = Bun.spawn(["bunx", "vite", "dev"], {
  cwd: root,
  env: { ...Bun.env, VEX_RENDERER_PORT: String(PORT) },
  stdio: ["ignore", "inherit", "inherit"],
})

process.on("exit", () => vite.kill())

let ready = false

// Only our own page arriving counts, in case the port is taken between the probe and the bind.
for (let attempt = 0; attempt < 100; attempt += 1) {
  if (vite.exitCode !== null) break

  ready = await servingPage(RENDERER_URL)

  if (ready) break

  await Bun.sleep(200)
}

if (!ready) {
  vite.kill()

  console.error(
    `The page's dev server stopped before it served a page at ${RENDERER_URL}. Vite's output above says why.`,
  )

  process.exit(1)
}

const electron =
  process.platform === "darwin"
    ? await macDevBundle()
    : join(electronDir, "dist", readFileSync(join(electronDir, "path.txt"), "utf8").trim())

const child = Bun.spawn([electron, root, ...Bun.argv.slice(2)], {
  cwd: root,
  env: {
    ...Bun.env,
    VEX_URL: Bun.env.VEX_URL ?? Bun.env.KRIYABOT_URL ?? "http://localhost:3000",
    VEX_RENDERER_URL: RENDERER_URL,
  },
  stdio: ["inherit", "inherit", "inherit"],
})

const code = await child.exited

vite.kill()

process.exit(code)
