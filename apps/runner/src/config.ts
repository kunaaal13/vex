import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

import { z } from "zod"

/** Where `pair` saves the runner's credentials (mode 600). */
export const CONFIG_FILE = join(homedir(), ".kriyabot", "runner.json")

/** The folder bots work in when `--root` is not given. */
export const DEFAULT_ROOT = join(homedir(), "kriyabot-workspace")

/** The saved pairing: where Kriya is, and who this runner is there. */
export const Config = z.object({
  url: z.string(),
  userId: z.string(),
  runnerId: z.string(),
  secret: z.string(),
  name: z.string(),
})

/** The saved pairing, parsed. */
export type Config = z.infer<typeof Config>

/** The value after `--<name>` in `args`, if given. */
export function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`)

  return index === -1 ? undefined : args[index + 1]
}

/** The saved pairing; exits with a hint when the runner was never paired. */
export function readConfig(): Config {
  if (!existsSync(CONFIG_FILE)) {
    console.error("Not paired yet. In Kriya: Settings → Runners → Add runner.")
    process.exit(1)
  }

  return Config.parse(JSON.parse(readFileSync(CONFIG_FILE, "utf8")))
}
