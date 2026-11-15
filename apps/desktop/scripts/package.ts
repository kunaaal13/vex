/**
 * Packages the desktop app for this machine's OS and CPU into `release/`:
 *
 * 1. Builds `dist/` (set `VEX_URL` to bake in the production address).
 * 2. Stages the app (`dist/` plus a minimal package.json; everything else is bundled) and a
 *    runtime folder with the ACP adapters and their native CLIs, installed flat by Bun.
 * 3. Runs electron-builder: the adapters go to `Resources/runtime`, outside the asar, since the
 *    CLIs are executables. Signing and notarizing use electron-builder's usual environment
 *    (`CSC_LINK`/`CSC_NAME`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`).
 *
 * `bun run package -- --dir` makes only the unpacked app. Build each platform and CPU on a matching machine: Bun installs only this machine's CLI binaries.
 */
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { build, type MacConfiguration } from "electron-builder"
import { z } from "zod"

const root = join(import.meta.dir, "..")

const manifest = z
  .object({ version: z.string(), dependencies: z.record(z.string(), z.string()) })
  .parse(await Bun.file(join(root, "package.json")).json())

/** The packages installed into `Resources/runtime`: the adapters, at the app's pinned versions. */
const RUNTIME_PACKAGES = ["@agentclientprotocol/claude-agent-acp", "@agentclientprotocol/codex-acp"]

if (!(Bun.env.VEX_URL ?? Bun.env.KRIYABOT_URL)) {
  console.warn("VEX_URL is not set: the app will open http://localhost:3000 by default.")
}

await Bun.$`bun ${join(import.meta.dir, "build.ts")}`

// Staged outside the repo, so Bun treats the runtime as its own project, not a workspace member.
const stage = mkdtempSync(join(tmpdir(), "vex-desktop-"))
const appDir = join(stage, "app")
const runtimeDir = join(stage, "runtime")

cpSync(join(root, "dist"), appDir, { recursive: true, filter: (path) => !path.endsWith(".map") })

writeFileSync(
  join(appDir, "package.json"),
  JSON.stringify({
    name: "vex",
    productName: "Vex",
    version: manifest.version,
    description: "Vex desktop",
    main: "main.js",
    type: "module",
  }),
)

const runtimeDependencies = Object.fromEntries(
  RUNTIME_PACKAGES.map((name) => [name, manifest.dependencies[name] ?? "latest"]),
)

mkdirSync(runtimeDir, { recursive: true })

writeFileSync(
  join(runtimeDir, "package.json"),
  JSON.stringify({ name: "vex-runtime", private: true, dependencies: runtimeDependencies }),
)

await Bun.$`bun install --production --linker hoisted --ignore-scripts`.cwd(runtimeDir)

// Icon Composer assets require Xcode 26; older build machines can still ship the legacy icon.
const actool =
  process.platform === "darwin" ? await Bun.$`xcrun actool --version`.quiet().nothrow() : null
const actoolVersion = actool?.text().match(/<key>short-bundle-version<\/key>\s*<string>(\d+)/)
const adaptiveIcon = actool?.exitCode === 0 && Number(actoolVersion?.[1] ?? 0) >= 26

if (process.platform === "darwin" && !adaptiveIcon) {
  console.warn("Xcode 26 or later is needed for the adaptive app icon; using the standard icon.")
}

const signedMac = {
  category: "public.app-category.productivity",
  // The layered icon lets macOS choose an appearance; older macOS uses the ICNS fallback.
  icon: join(root, "build", adaptiveIcon ? "vex.icon" : "icon.icns"),
  target: ["dmg", "zip"],
  hardenedRuntime: true,
  entitlements: join(root, "build", "entitlements.mac.plist"),
  entitlementsInherit: join(root, "build", "entitlements.mac.plist"),
  notarize: Boolean(Bun.env.APPLE_TEAM_ID),
  extendInfo: {
    NSMicrophoneUsageDescription: "Vex uses the microphone for voice messages.",
  },
} satisfies MacConfiguration

// Without a Developer ID, sign ad hoc: the fuses edit the binary, and macOS kills an
// arm64 app whose signature no longer matches.
const mac: MacConfiguration =
  Bun.env.CSC_LINK || Bun.env.CSC_NAME ? signedMac : { ...signedMac, identity: "-" }

try {
  await build({
    config: {
      appId: "dev.vex.desktop",
      productName: "Vex",
      directories: {
        app: appDir,
        output: join(root, "release"),
        buildResources: join(root, "build"),
      },
      // Everything is bundled into main.js and preload.cjs; no node_modules belong in the asar
      // (electron-builder would otherwise collect apps/desktop's).
      files: ["**/*", "!node_modules{,/**}"],
      asar: true,
      // Native addons and the Windows hover helper must load from outside the asar.
      asarUnpack: ["**/*.node", "**/windows/dock-hover-*.exe"],
      npmRebuild: false,
      extraResources: [{ from: join(runtimeDir, "node_modules"), to: "runtime/node_modules" }],
      // `runAsNode` stays on: the runner starts each adapter with this app's binary as Node.
      electronFuses: {
        runAsNode: true,
        enableCookieEncryption: true,
        enableNodeOptionsEnvironmentVariable: false,
        enableNodeCliInspectArguments: false,
        enableEmbeddedAsarIntegrityValidation: true,
        onlyLoadAppFromAsar: true,
      },
      mac,
      win: { icon: join(root, "build", "icon.png"), target: ["nsis"] },
      linux: {
        icon: join(root, "build", "icon.png"),
        target: ["AppImage"],
        category: "Utility",
      },
      // `vex://invite/<code>` links from invite pages open the app. `kriyabot://` stays declared:
      // invite links and Google sign-in callbacks already sent use it, and the app still answers.
      protocols: [{ name: "Vex", schemes: ["vex", "kriyabot"] }],
      publish: { provider: "github", owner: "kunaaal13", repo: "kriyabot" },
    },
    // CI sets VEX_PUBLISH=1 to upload to a draft GitHub release (needs GH_TOKEN).
    publish: (Bun.env.VEX_PUBLISH ?? Bun.env.KRIYABOT_PUBLISH) === "1" ? "always" : "never",
    // `--dir`: an unpacked app only, for a quick local check.
    dir: Bun.argv.includes("--dir"),
  })
} finally {
  rmSync(stage, { recursive: true, force: true })
}

console.log(`Packaged into ${join(root, "release")}`)
