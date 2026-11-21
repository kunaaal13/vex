import { type ChildProcess, spawn } from "node:child_process"

import { isUndefined } from "@vex/core/utils/guards"
import type { ExecLimit } from "@vex/engines/checkpoints"

import { childEnvironment } from "./child-env"

/** The most stdout an unlimited command may print before it fails. Patches can be large. */
const MAX_BUFFER = 64 * 1024 * 1024

/** The most of a command's stderr kept for its error. */
const MAX_STDERR = 4000

/** How long a local command (git status, add, commit, diff) may run before it is stopped. */
export const COMMAND_TIMEOUT_MS = 2 * 60_000

/** How long a command that talks to a remote (push, fetch, `gh`) may run before it is stopped. */
export const NETWORK_TIMEOUT_MS = 10 * 60_000

/** How long a stopped command's tree gets to exit after SIGTERM before it is force-killed. */
const FORCE_KILL_GRACE_MS = 2_000

/** A command's environment: a child's, where git never stops to ask for a password. */
const commandEnv = () => childEnvironment(process.env, { GIT_TERMINAL_PROMPT: "0" })

/** How {@link runProcess} runs a command, beyond {@link ExecLimit}. */
export interface ProcessOptions extends ExecLimit {
  /** The folder it runs in; the runner's own when absent. */
  cwd?: string
  /** Its whole environment; the runner's own (with git prompts off) when absent. */
  env?: Readonly<Record<string, string | undefined>>
  /** The most stdout it may print when `maxBytes` is absent; past it the command fails. */
  maxBuffer?: number
}

/** Sends `signal` to `child`'s whole tree: its process group on POSIX, `taskkill /t` on Windows. */
function killTree(child: ChildProcess, signal: "SIGTERM" | "SIGKILL"): void {
  const pid = child.pid

  if (isUndefined(pid)) return

  if (process.platform === "win32") {
    const args = ["/pid", String(pid), "/t"]

    if (signal === "SIGKILL") args.push("/f")

    const taskkill = spawn("taskkill.exe", args, { stdio: "ignore", windowsHide: true })

    taskkill.on("error", () => child.kill(signal))

    return
  }

  try {
    process.kill(-pid, signal)
  } catch {
    // The group may already have exited.
    child.kill(signal)
  }
}

/**
 * Runs `argv` and resolves its stdout, rejecting on a non-zero exit. The command leads its own
 * process group, so a deadline (`timeoutMs`, {@link COMMAND_TIMEOUT_MS} by default) or an aborted
 * `signal` stops it and everything it started, and rejects. With `maxBytes`, the command is
 * stopped as soon as stdout passes it, and what it printed so far resolves: longer than the
 * limit, so the caller knows there was more.
 */
export function runProcess(argv: readonly string[], options: ProcessOptions = {}): Promise<string> {
  const [command = "git", ...args] = argv
  const { maxBytes, signal, cwd } = options
  const timeoutMs = options.timeoutMs ?? COMMAND_TIMEOUT_MS
  const maxBuffer = options.maxBuffer ?? MAX_BUFFER

  if (signal?.aborted) return Promise.reject(new Error(`${command} was cancelled`))

  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd,
      env: options.env ?? commandEnv(),
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    })
    const chunks: Buffer[] = []
    let bytes = 0
    let full = false
    let stopped: string | null = null
    let stderr = ""
    let forceKill: ReturnType<typeof setTimeout> | undefined

    /** Ends the command's tree: SIGTERM first, so git can drop its lock files, then SIGKILL. */
    const stop = (reason: string) => {
      if (stopped !== null) return

      stopped = reason
      killTree(child, "SIGTERM")
      forceKill = setTimeout(() => killTree(child, "SIGKILL"), FORCE_KILL_GRACE_MS)
      forceKill.unref()
    }
    const onAbort = () => stop(`${command} was cancelled`)
    const timer = setTimeout(
      () => stop(`${command} did not finish within ${Math.round(timeoutMs / 1000)}s`),
      timeoutMs,
    )

    signal?.addEventListener("abort", onAbort, { once: true })

    const cleanup = () => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", onAbort)
    }

    child.stdout.on("data", (chunk: Buffer) => {
      if (full || stopped !== null) return

      chunks.push(chunk)
      bytes += chunk.byteLength

      if (!isUndefined(maxBytes) && bytes > maxBytes) {
        // Enough read: stop the command and resolve what it printed.
        full = true
        killTree(child, "SIGKILL")

        return
      }

      if (isUndefined(maxBytes) && bytes > maxBuffer) stop(`${command} printed too much output`)
    })
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < MAX_STDERR) stderr += chunk.toString("utf8")
    })
    child.on("error", (cause) => {
      cleanup()
      reject(cause)
    })
    child.on("close", (code) => {
      cleanup()

      if (stopped !== null) {
        // The pending force-kill still ends any descendant that ignored SIGTERM.
        reject(new Error(stopped))

        return
      }

      clearTimeout(forceKill)

      if (full || code === 0) {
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

/**
 * The runner's checkpoint, project and worktree `Exec`: {@link runProcess} with the runner's
 * environment, under the caller's `limit` (byte cap, deadline, abort signal).
 */
export function runCommand(argv: string[], limit?: ExecLimit): Promise<string> {
  return runProcess(argv, limit)
}
