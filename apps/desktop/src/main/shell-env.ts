import { execFile } from "node:child_process"
import { userInfo } from "node:os"

import type { RunnerLog } from "@kriyabot/runner/log"
import { errorMessage } from "@kriyabot/shared/errors"

import { mergePath, parseShellEnv, shellEnvCommand } from "./shell-env-output"

/** A login shell that hangs (a prompt in an rc file) is given up on after this long. */
const PROBE_TIMEOUT_MS = 5000

/** Runs `shell -ilc <command>` and resolves its stdout, or null when it fails or times out. */
function probe(shell: string, command: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      shell,
      ["-ilc", command],
      { timeout: PROBE_TIMEOUT_MS, encoding: "utf8", env: process.env },
      (error, stdout) => resolve(error ? null : stdout),
    )
  })
}

/**
 * Copies PATH and friends from the user's login shell into `process.env`. An app opened from the
 * Dock or at login gets launchd's bare PATH, so without this the CLIs' shell commands would not
 * find `git`, `bun` or Homebrew tools. Windows is not supported by the runner, so it is skipped.
 */
export async function loadShellEnvironment(log: RunnerLog): Promise<void> {
  if (process.platform === "win32") return

  const fallback = process.platform === "darwin" ? "/bin/zsh" : "/bin/bash"

  const candidates = [process.env["SHELL"], userInfo().shell, fallback].filter(
    (shell): shell is string => Boolean(shell),
  )

  for (const shell of new Set(candidates)) {
    try {
      const output = await probe(shell, shellEnvCommand())

      if (!output) continue

      const env = parseShellEnv(output)

      for (const [name, value] of Object.entries(env)) {
        if (name === "PATH") continue

        process.env[name] ??= value
      }

      process.env["PATH"] = mergePath(env["PATH"], process.env["PATH"])

      return
    } catch (cause) {
      log.error(`Could not read ${shell}'s environment: ${errorMessage(cause, "unknown error")}`)
    }
  }

  log.error("Could not read the login shell's environment; CLIs get the app's own PATH.")
}
