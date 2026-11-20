import { execFile, spawn } from "node:child_process"
import { promisify } from "node:util"

import { isUndefined } from "@vex/core/shared/guards"
import type { ExecLimit } from "@vex/engines/checkpoints"

const execFileAsync = promisify(execFile)

/** The most stdout an unlimited command may print before it fails. Patches can be large. */
const MAX_BUFFER = 64 * 1024 * 1024

/** The most of a limited command's stderr kept for its error. */
const MAX_STDERR = 4000

/** A command's environment: git never stops to ask for a password. */
const commandEnv = () => ({ ...process.env, GIT_TERMINAL_PROMPT: "0" })

/**
 * Runs `argv` (git, for checkpoints, projects and worktrees) and resolves its stdout, rejecting on a
 * non-zero exit. With `limit`, the command is stopped as soon as stdout passes `limit.maxBytes`,
 * and what it printed so far resolves: longer than the limit, so the caller knows there was more.
 */
export async function runCommand(argv: string[], limit?: ExecLimit): Promise<string> {
  const [command = "git", ...args] = argv

  if (isUndefined(limit)) {
    const { stdout } = await execFileAsync(command, args, {
      maxBuffer: MAX_BUFFER,
      env: commandEnv(),
    })

    return stdout
  }

  const { maxBytes } = limit

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { env: commandEnv(), stdio: ["ignore", "pipe", "pipe"] })
    const chunks: Buffer[] = []
    let bytes = 0
    let stopped = false
    let stderr = ""

    child.stdout.on("data", (chunk: Buffer) => {
      if (stopped) return

      chunks.push(chunk)
      bytes += chunk.byteLength

      if (bytes <= maxBytes) return

      stopped = true
      child.kill()
    })
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_STDERR) stderr += chunk.toString("utf8")
    })
    child.on("error", reject)
    child.on("close", (code) => {
      if (stopped || code === 0) {
        resolve(Buffer.concat(chunks).toString("utf8"))

        return
      }

      const reason = stderr.trim().slice(0, MAX_STDERR)

      reject(
        new Error(`${command} exited with ${code ?? "a signal"}${reason ? `: ${reason}` : ""}`),
      )
    })
  })
}
