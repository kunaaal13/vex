/**
 * Packages the desktop app for this machine's OS and CPU into `release/`:
 *
 * 1. Builds `dist/` for the hosted app, or for the origin in `VEX_URL`.
 * 2. Stages the app (`dist/` plus a minimal package.json; everything else is bundled) and a
 *    runtime folder with the ACP adapters and their native CLIs, installed flat by Bun.
 * 3. Runs electron-builder: the adapters go to `Resources/runtime`, outside the asar, since the
 *    CLIs are executables. macOS publishing (`VEX_PUBLISH=1`) requires Developer ID signing and
 *    notarization. A local macOS build can sign ad hoc.
 *
 * It refuses to package when `build/windows` does not match its `SHA256SUMS`.
 *
 * `bun run package -- --dir` makes only the unpacked app. Build each platform and CPU on a matching machine: Bun installs only this machine's CLI binaries.
 */
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { build, type MacConfiguration } from "electron-builder"
import { z } from "zod"

import {
  checksumMismatches,
  macNotarizationConfigured,
  macSigning,
  UNSIGNED_RELEASE,
} from "./release-checks"
import { installDesktopRuntime } from "./runtime"

const root = join(import.meta.dir, "..")

const manifest = z
  .object({ version: z.string() })
  .parse(await Bun.file(join(root, "package.json")).json())

// VEX_PUBLISH=1 uploads to a draft GitHub release and needs GH_TOKEN.
const publish = (Bun.env.VEX_PUBLISH ?? Bun.env.KRIYABOT_PUBLISH) === "1"
const unpackedOnly = Bun.argv.includes("--dir")
const debPreview = Bun.argv.includes("--deb")
const productionUrl = "https://app.tryvex.cc"
const appUrl = Bun.env.VEX_URL ?? Bun.env.KRIYABOT_URL ?? productionUrl

if (debPreview && (process.platform !== "linux" || publish)) {
  console.error("The Debian package preview builds on Linux for private testing.")
  process.exit(1)
}

if (publish && URL.parse(appUrl)?.href !== `${productionUrl}/`) {
  console.error(`Set VEX_URL=${productionUrl} before publishing Vex.`)
  process.exit(1)
}

if (publish && Bun.env.PUBLISH_FOR_PULL_REQUEST === "true") {
  console.error("Publish Vex from a release build outside a pull request.")
  process.exit(1)
}

// The Windows hover helpers are committed executables: ship only the bytes their checksums name.
// Rebuild them with native/build-windows-dock-hover.sh, which rewrites the checksums too.
const tampered = checksumMismatches(join(root, "build", "windows"))

if (tampered.length > 0) {
  console.error(
    `build/windows does not match its SHA256SUMS (${tampered.join(", ")}). Rebuild with native/build-windows-dock-hover.sh.`,
  )
  process.exit(1)
}

// Checked before the build: a release must never go out signed ad hoc.
const signing = process.platform === "darwin" ? macSigning(Bun.env, publish) : "ad-hoc"

if (signing === "refused") {
  console.error(UNSIGNED_RELEASE)
  process.exit(1)
}

const notarize = signing === "identity" && macNotarizationConfigured(Bun.env)

if (publish && process.platform === "darwin" && !notarize) {
  console.error(
    "Configure electron-builder's Apple notarization credentials before publishing Vex.",
  )
  process.exit(1)
}

await Bun.$`bun ${join(import.meta.dir, "build.ts")}`.env({ ...Bun.env, VEX_URL: appUrl })

// Staged outside the repo, so Bun treats the runtime as its own project, not a workspace member.
const stage = mkdtempSync(join(tmpdir(), "vex-desktop-"))
const appDir = join(stage, "app")
const runtimeDir = join(stage, "runtime")

try {
  cpSync(join(root, "dist"), appDir, { recursive: true, filter: (path) => !path.endsWith(".map") })

  writeFileSync(
    join(appDir, "package.json"),
    JSON.stringify({
      name: "vex",
      productName: "Vex",
      version: manifest.version,
      description: "Vex desktop",
      homepage: "https://tryvex.cc",
      main: "main.js",
      type: "module",
    }),
  )

  await installDesktopRuntime(root, runtimeDir)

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
    type: publish ? "distribution" : null,
    forceCodeSigning: publish,
    hardenedRuntime: true,
    entitlements: join(root, "build", "entitlements.mac.plist"),
    entitlementsInherit: join(root, "build", "entitlements.mac.plist"),
    notarize,
    extendInfo: {
      NSMicrophoneUsageDescription: "Vex uses the microphone for voice messages.",
    },
  } satisfies MacConfiguration

  // Without a Developer ID, a local build signs ad hoc: the fuses edit the binary, and macOS kills
  // an arm64 app whose signature no longer matches. Publishing refused that case above.
  const mac: MacConfiguration = signing === "identity" ? signedMac : { ...signedMac, identity: "-" }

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
      win: {
        // Built from icon.png to avoid converting it during Windows packaging.
        icon: join(root, "build", "icon.ico"),
        target: ["nsis"],
        forceCodeSigning: publish,
      },
      linux: {
        icon: join(root, "build", "icon.png"),
        target: [debPreview ? "deb" : "AppImage"],
        category: "Utility",
      },
      deb: { maintainer: "Vex <hello@tryvex.cc>" },
      // Legacy AppImage tooling puts --no-sandbox in the desktop entry by default.
      appImage: { executableArgs: [] },
      // `vex://invite/<code>` links from invite pages open the app. `kriyabot://` stays declared:
      // invite links and Google sign-in callbacks already sent use it, and the app still answers.
      protocols: [{ name: "Vex", schemes: ["vex", "kriyabot"] }],
      afterSign: publish
        ? async ({ appOutDir, electronPlatformName }) => {
            if (electronPlatformName === "darwin") {
              const app = join(appOutDir, "Vex.app")
              const signature = await Bun.$`codesign -d --verbose=4 ${app}`.quiet()

              if (!/^Authority=Developer ID Application:/m.test(signature.stderr.toString())) {
                throw new Error("The Vex release is missing a Developer ID Application signature.")
              }

              await Bun.$`codesign --verify --deep --strict ${app}`
              await Bun.$`xcrun stapler validate ${app}`
            } else if (electronPlatformName === "win32" && !unpackedOnly) {
              const feed = await Bun.file(join(appOutDir, "resources", "app-update.yml")).text()
              const name = z.string().trim().min(1)
              const updater = z.object({ publisherName: z.union([name, z.array(name).min(1)]) })

              if (!updater.safeParse(Bun.YAML.parse(feed)).success) {
                throw new Error("The Vex release is missing a Windows update publisher identity.")
              }
            }
          }
        : null,
      publish:
        process.platform === "win32" && !publish
          ? null
          : { provider: "github", owner: "kunaaal13", repo: "vex" },
    },
    publish: publish ? "always" : "never",
    // `--dir`: an unpacked app only, for a quick local check.
    dir: unpackedOnly,
  })
} finally {
  rmSync(stage, { recursive: true, force: true })
}

console.log(`Packaged into ${join(root, "release")}`)
