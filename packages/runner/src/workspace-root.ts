import { existsSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"

/**
 * The folder bots work in when none is given, shared by the CLI runner and the desktop app:
 * `~/vex-workspace`, unless the pre-rename `~/kriyabot-workspace` is the only one there is. That
 * folder holds the bots' folders, their shadow checkpoint repositories and the delivery log, so
 * starting in an empty new one would look like every bot's work had vanished.
 */
export function defaultWorkspaceRoot(home: string = homedir()): string {
  const current = join(home, "vex-workspace")
  const previous = join(home, "kriyabot-workspace")

  if (existsSync(current) || !existsSync(previous)) return current

  return previous
}
