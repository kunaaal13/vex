import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { Readable, Writable } from "node:stream"
import { setTimeout as sleep } from "node:timers/promises"

import type { RunnerEngine } from "@kriyabot/protocol/runner"
import { errorMessage } from "@kriyabot/shared/errors"
import { isObject, isString } from "@kriyabot/shared/guards"

import type { RunnerLog } from "./log"

/** The ACP adapter package each engine runs. */
export const ADAPTER_PACKAGES: Record<RunnerEngine, string> = {
  codex: "@agentclientprotocol/codex-acp",
  "claude-code": "@agentclientprotocol/claude-agent-acp",
}

/** How long a stopped adapter gets to exit on SIGTERM before its group gets SIGKILL. */
const KILL_GRACE_MS = 5000

/** How long `stopAllAdapters` waits between SIGTERM and SIGKILL. */
const SHUTDOWN_GRACE_MS = 1500

/** How to start an engine's adapter: the program, its arguments and extra environment. */
export interface AdapterCommand {
  command: string
  args: string[]
  env: Record<string, string>
}

/**
 * Finds how to start an engine's adapter on this computer, or null when it is not installed. The
 * CLI runs the adapter's script with Node; the desktop app runs it with Electron as Node.
 */
export type AdapterLauncher = (engine: RunnerEngine) => AdapterCommand | null

/** Process groups started and not yet killed, so the runner can end them all when it exits. */
const groups = new Set<number>()

/** A started ACP adapter: its streams for the ACP client, and how to stop it with its children. */
export interface RunningAdapter {
  io: { stdin: WritableStream<Uint8Array>; stdout: ReadableStream<Uint8Array> }
  /** Ends the adapter's whole process group (the CLI it spawned included). Safe to call twice. */
  stop: () => void
}

/**
 * The adapter's entry script (its package's `bin`), found in the nearest `node_modules` at or
 * above `from`; null when it is not installed there.
 */
export function findAdapterScript(engine: RunnerEngine, from: string): string | null {
  const name = ADAPTER_PACKAGES[engine]

  for (let dir = from; dir !== dirname(dir); dir = dirname(dir)) {
    const root = join(dir, "node_modules", ...name.split("/"))
    const manifest = join(root, "package.json")

    if (!existsSync(manifest)) continue

    const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"))
    const bin = isObject(parsed) ? parsed["bin"] : null
    const entry = isObject(bin) ? Object.values(bin).find(isString) : null

    return entry ? join(root, entry) : null
  }

  return null
}

/** Sends `signal` to every process in group `pgid`; false once the group is gone. */
function signalGroup(pgid: number, signal: NodeJS.Signals, log: RunnerLog): boolean {
  try {
    process.kill(-pgid, signal)

    return true
  } catch (cause) {
    // ESRCH: nothing left in the group, which is the goal.
    if (!errorMessage(cause, "").includes("ESRCH")) {
      log.error(`Could not stop process group ${pgid}: ${errorMessage(cause, "unknown error")}`)
    }

    return false
  }
}

/**
 * Starts an engine's ACP adapter in `cwd`, as web streams for the ACP client. It leads its own
 * process group (`detached`), so stopping it also ends the `codex`/`claude` processes it started.
 */
export function spawnAdapter(
  launch: AdapterCommand,
  cwd: string,
  log: RunnerLog,
  env: Record<string, string> = {},
): RunningAdapter {
  mkdirSync(cwd, { recursive: true })

  const child = spawn(launch.command, launch.args, {
    cwd,
    env: { ...process.env, ...launch.env, ...env },
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  })

  const pid = child.pid

  if (pid === undefined) throw new Error(`Could not start ${launch.command}`)

  groups.add(pid)

  // The adapter's own logs, into the runner's log.
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (chunk: string) => log.info(chunk.trimEnd()))
  child.on("error", (cause) => log.error(`Adapter error: ${errorMessage(cause, "unknown error")}`))

  let stopped = false

  return {
    io: {
      stdin: Writable.toWeb(child.stdin),
      stdout: Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    },
    stop: () => {
      if (stopped) return

      stopped = true

      const alive = signalGroup(pid, "SIGTERM", log)

      if (!alive) {
        groups.delete(pid)

        return
      }

      // A CLI that ignores SIGTERM still goes; unref so this timer never holds the runner open.
      setTimeout(() => {
        signalGroup(pid, "SIGKILL", log)
        groups.delete(pid)
      }, KILL_GRACE_MS).unref()
    },
  }
}

/** Ends every adapter group this runner started (SIGTERM, then SIGKILL): for the runner's exit. */
export async function stopAllAdapters(log: RunnerLog): Promise<void> {
  const live = [...groups].filter((pgid) => signalGroup(pgid, "SIGTERM", log))

  if (live.length === 0) return

  await sleep(SHUTDOWN_GRACE_MS)

  for (const pgid of live) signalGroup(pgid, "SIGKILL", log)

  groups.clear()
}

/**
 * Starts each adapter by running its script directly (its `#!/usr/bin/env node` line picks Node),
 * as installed beside this package. The CLI's launcher.
 */
export function scriptLauncher(from: string = import.meta.dirname): AdapterLauncher {
  return (engine) => {
    const script = findAdapterScript(engine, from)

    return script ? { command: script, args: [], env: {} } : null
  }
}
