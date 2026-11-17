import { copyFileSync, mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

import { z } from "zod"

const pinnedVersion = z.string().regex(/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/)
const runtimeManifest = z.strictObject({
  name: z.literal("vex-desktop-runtime"),
  private: z.literal(true),
  dependencies: z.strictObject({
    "@agentclientprotocol/claude-agent-acp": pinnedVersion,
    "@agentclientprotocol/codex-acp": pinnedVersion,
  }),
})

/** Stages matching, pinned adapters with their lockfile and the repository's install policy. */
export function stageDesktopRuntime(desktopRoot: string, target: string): void {
  const runtime = runtimeManifest.parse(
    JSON.parse(readFileSync(join(desktopRoot, "runtime/package.json"), "utf8")),
  )
  const desktop = z
    .object({ dependencies: z.record(z.string(), z.string()) })
    .parse(JSON.parse(readFileSync(join(desktopRoot, "package.json"), "utf8")))

  const lock = z
    .object({
      workspaces: z.object({
        "": z.object({ dependencies: runtimeManifest.shape.dependencies }),
      }),
    })
    .parse(Bun.JSONC.parse(readFileSync(join(desktopRoot, "runtime/bun.lock"), "utf8")))

  const lockedVersions = new Map(Object.entries(lock.workspaces[""].dependencies))

  for (const [name, version] of Object.entries(runtime.dependencies)) {
    if (desktop.dependencies[name] !== version) {
      throw new Error(`Desktop and runtime adapter versions must match: ${name}`)
    }

    if (lockedVersions.get(name) !== version) {
      throw new Error(`Regenerate the desktop runtime lockfile for ${name}`)
    }
  }

  mkdirSync(target, { recursive: true })

  for (const file of ["package.json", "bun.lock"]) {
    copyFileSync(join(desktopRoot, "runtime", file), join(target, file))
  }

  copyFileSync(join(desktopRoot, "../../bunfig.toml"), join(target, "bunfig.toml"))
}

/** Installs exactly the reviewed runtime graph, without running package lifecycle scripts. */
export async function installDesktopRuntime(desktopRoot: string, target: string): Promise<void> {
  stageDesktopRuntime(desktopRoot, target)
  // The manifest schema permits only production dependencies.
  await Bun.$`bun install --frozen-lockfile --linker hoisted --ignore-scripts`.cwd(target)
}
