import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { RunnerConfig } from "@vex/runner/config"

/** Where `pair` saves the runner's credentials (mode 600). */
export const CONFIG_FILE = join(homedir(), ".vex", "runner.json")

/**
 * Where the runner kept its credentials before the rename. A runner paired by an older build is
 * still paired: `readConfig` reads this when the new file is not there, and the next `pair`
 * writes the new one.
 */
export const LEGACY_CONFIG_FILE = join(homedir(), ".kriyabot", "runner.json")

/** The folder bots work in when `--root` is not given. */
export const DEFAULT_ROOT = join(homedir(), "vex-workspace")

/**
 * The folder bots worked in before the rename. A runner started without `--root` keeps using it
 * when it exists, so a user's bots and their checkpoints do not appear to vanish.
 */
export const LEGACY_DEFAULT_ROOT = join(homedir(), "kriyabot-workspace")

/** The value after `--<name>` in `args`, if given. */
export function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`)

  return index === -1 ? undefined : args[index + 1]
}

/** The file this machine's pairing is in: the new one, else the pre-rename one, else null. */
export function configFile(): string | null {
  if (existsSync(CONFIG_FILE)) return CONFIG_FILE

  return existsSync(LEGACY_CONFIG_FILE) ? LEGACY_CONFIG_FILE : null
}

/** The saved pairing, or null when it is missing or needs to be replaced. Read errors propagate. */
export function savedPairing(): RunnerConfig | null {
  const file = configFile()

  if (file === null) return null

  const contents = readFileSync(file, "utf8")
  let config: ReturnType<typeof RunnerConfig.safeParse>

  try {
    config = RunnerConfig.safeParse(JSON.parse(contents))
  } catch {
    return null
  }

  if (!config.success) return null

  const url = URL.parse(config.data.url)

  if (!url || (url.protocol !== "https:" && url.protocol !== "http:")) return null

  if (url.username || url.password) return null

  if (!config.data.userId.trim() || !config.data.runnerId.trim() || !config.data.secret.trim())
    return null

  return config.data
}

/** The saved pairing, with a repair hint for a missing or invalid file. */
export function readConfig(): RunnerConfig {
  const config = savedPairing()

  if (!config) throw new Error("Run the Vex installer to pair this computer.")

  return config
}
