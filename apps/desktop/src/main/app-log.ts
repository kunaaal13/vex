import { appendFileSync, chmodSync, mkdirSync, renameSync, statSync } from "node:fs"
import { join } from "node:path"

import type { RunnerLog } from "@vex/runner/log"
import { app } from "electron"

/** Past this size the log moves to `main.old.log` and a fresh one starts. */
const MAX_LOG_BYTES = 5 * 1024 * 1024

/**
 * The app's log: `~/Library/Logs/Kriyabot/main.log` on macOS, `~/.config/Kriyabot/logs` on Linux.
 * The folder comes from Electron's `logs` path, which follows `app.getName()`: the name stays
 * "Kriyabot" on purpose (`safeStorage` derives its keychain entry from it), even though the app
 * people see is Vex. The runner's and the CLIs' output lands here too. Also echoed to the terminal
 * in development.
 */
export function createAppLog(): RunnerLog {
  const dir = app.getPath("logs")
  const file = join(dir, "main.log")

  mkdirSync(dir, { recursive: true, mode: 0o700 })

  // Older versions could leave CLI output readable by other users on this computer.
  for (const path of [dir, file, join(dir, "main.old.log")]) {
    try {
      chmodSync(path, path === dir ? 0o700 : 0o600)
    } catch {
      // Missing files and filesystems without chmod do not prevent logging.
    }
  }

  const write = (level: string, line: string) => {
    if (!app.isPackaged) console.log(`[${level}] ${line}`)

    try {
      const size = statSync(file, { throwIfNoEntry: false })?.size ?? 0

      if (size > MAX_LOG_BYTES) renameSync(file, join(dir, "main.old.log"))

      appendFileSync(file, `${new Date().toISOString()} ${level} ${line}\n`, { mode: 0o600 })
    } catch {
      // A full or read-only disk must not take the runner down with it.
    }
  }

  return {
    info: (line) => write("info", line),
    error: (line) => write("error", line),
  }
}
