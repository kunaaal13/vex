import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { RunnerConfig } from "@kriyabot/runner/config"

/** Where `pair` saves the runner's credentials (mode 600). */
export const CONFIG_FILE = join(homedir(), ".kriyabot", "runner.json")

/** The folder bots work in when `--root` is not given. */
export const DEFAULT_ROOT = join(homedir(), "kriyabot-workspace")

/** The value after `--<name>` in `args`, if given. */
export function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`)

  return index === -1 ? undefined : args[index + 1]
}

/** The saved pairing; exits with a hint when the runner was never paired. */
export function readConfig(): RunnerConfig {
  if (!existsSync(CONFIG_FILE)) {
    console.error("Not paired yet. In Kriya: Settings → Runners → Add runner.")
    process.exit(1)
  }

  return RunnerConfig.parse(JSON.parse(readFileSync(CONFIG_FILE, "utf8")))
}
