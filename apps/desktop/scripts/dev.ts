/**
 * Runs the desktop app against the local web app: builds `dist/`, makes sure Electron's binary is
 * downloaded (Bun skips its install script), then starts Electron. Start `bun run dev` first.
 * `KRIYABOT_URL` points it at another Kriya.
 *
 * On macOS it runs a renamed copy of Electron.app ("Kriyabot Dev", with Kriya's icon), since the
 * menu bar and Dock take the app's name and icon from its bundle, not from the running code.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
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

/** The dev bundle's executable, made once per Electron version (an APFS clone, so it is cheap). */
async function macDevBundle(): Promise<string> {
  const app = join(root, ".electron", "Kriyabot Dev.app")
  const stamp = join(root, ".electron", "version")
  const fresh = existsSync(stamp) && readFileSync(stamp, "utf8") === electronVersion

  if (!fresh) {
    console.log("Preparing Kriyabot Dev.app…")
    rmSync(join(root, ".electron"), { recursive: true, force: true })
    mkdirSync(join(root, ".electron"), { recursive: true })
    await Bun.$`cp -Rc ${join(electronDir, "dist", "Electron.app")} ${app}`

    const plist = join(app, "Contents", "Info.plist")

    for (const [key, value] of [
      ["CFBundleName", "Kriyabot Dev"],
      ["CFBundleDisplayName", "Kriyabot Dev"],
      ["CFBundleIdentifier", "dev.kriya.desktop.dev"],
    ]) {
      await Bun.$`/usr/libexec/PlistBuddy -c ${`Set :${key} ${value}`} ${plist}`
    }

    await writeIcon(app)
    // Editing the bundle breaks Electron's ad-hoc signature; macOS will not start it unsigned.
    await Bun.$`codesign --force --deep --sign - ${app}`.quiet()
    writeFileSync(stamp, electronVersion)
  }

  return join(app, "Contents", "MacOS", "Electron")
}

if (!existsSync(join(electronDir, "path.txt"))) {
  console.log("Downloading Electron…")
  await Bun.$`node ${join(electronDir, "install.js")}`
}

await Bun.$`bun ${join(import.meta.dir, "build.ts")}`

const electron =
  process.platform === "darwin"
    ? await macDevBundle()
    : join(electronDir, "dist", readFileSync(join(electronDir, "path.txt"), "utf8").trim())

const child = Bun.spawn([electron, root, ...Bun.argv.slice(2)], {
  cwd: root,
  env: { ...Bun.env, KRIYABOT_URL: Bun.env.KRIYABOT_URL ?? "http://localhost:3000" },
  stdio: ["inherit", "inherit", "inherit"],
})

process.exit(await child.exited)
