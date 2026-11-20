import { copyFileSync, existsSync, mkdtempSync, renameSync, rmSync } from "node:fs"
import { isAbsolute, join } from "node:path"

import { RunnerEngine } from "@vex/core/protocol/runner"
import { type AdapterLauncher, CLI_EXECUTABLES, scriptLauncher } from "@vex/runner/adapter"

function installAdapter(directory: string, target: string, reuseCli: boolean): void {
  const staging = mkdtempSync(join(directory, ".install-"))

  try {
    copyFileSync(join(directory, "package.json"), join(staging, "package.json"))
    copyFileSync(join(directory, "bun.lock"), join(staging, "bun.lock"))

    const args = ["--no-env-file", "install", "--frozen-lockfile", "--ignore-scripts"]

    if (reuseCli) args.push("--omit=optional")

    const install = Bun.spawnSync([Bun.which("bun") ?? process.execPath, ...args], {
      cwd: staging,
      stdout: "inherit",
      stderr: "inherit",
      timeout: 120_000,
    })

    if (install.exitCode !== 0) throw new Error("Could not install the runner adapter.")

    // A simultaneous installer may finish first. Nothing launches from a partial install.
    try {
      renameSync(staging, target)
    } catch (cause) {
      if (!existsSync(target)) throw cause
    }
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

/** Prepares just the native CLI fallbacks this computer needs, then opens each pinned adapter. */
export function prepareAdapters(): AdapterLauncher {
  const runtime = join(import.meta.dirname, "runtime")

  if (!existsSync(runtime)) return scriptLauncher(undefined, (name) => Bun.which(name))

  const launchers = new Map<RunnerEngine, AdapterLauncher>()

  for (const engine of RunnerEngine.options) {
    const cli = CLI_EXECUTABLES[engine]
    const binary = Bun.which(cli)
    const reuseCli = binary !== null && isAbsolute(binary)
    const directory = join(runtime, engine)
    const bundled = join(directory, "bundled")
    const target = reuseCli && !existsSync(bundled) ? join(directory, "adapter") : bundled

    if (!existsSync(target)) {
      const action = reuseCli ? "Using installed" : "Installing bundled"

      console.log(`${action} ${cli}. Preparing the Vex adapter.`)
      installAdapter(directory, target, reuseCli)
    }

    launchers.set(
      engine,
      scriptLauncher(target, (name) => Bun.which(name)),
    )
  }

  return (engine) => launchers.get(engine)?.(engine) ?? null
}
