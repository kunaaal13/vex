import { existsSync, mkdirSync } from "node:fs"
import { dirname, join } from "node:path"

import type { RunnerEngine } from "@kriyabot/protocol/runner"
import { errorMessage } from "@kriyabot/shared/errors"

/** The ACP adapter each engine runs, from this package's dependencies. */
const ADAPTERS: Record<RunnerEngine, string> = {
  codex: "codex-acp",
  "claude-code": "claude-agent-acp",
}

/** How long a stopped adapter gets to exit on SIGTERM before its group gets SIGKILL. */
const KILL_GRACE_MS = 5000

/** Process groups started and not yet killed, so the runner can end them all when it exits. */
const groups = new Set<number>()

/** A started ACP adapter: its streams for the ACP client, and how to stop it with its children. */
export interface RunningAdapter {
  io: { stdin: WritableStream<Uint8Array>; stdout: ReadableStream<Uint8Array> }
  /** Ends the adapter's whole process group (the CLI it spawned included). Safe to call twice. */
  stop: () => void
}

/** The adapter's executable in node_modules/.bin, if installed. */
export function adapterPath(engine: RunnerEngine): string | null {
  for (let dir = import.meta.dir; dir !== dirname(dir); dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", ".bin", ADAPTERS[engine])

    if (existsSync(candidate)) return candidate
  }

  return null
}

/** Sends `signal` to every process in group `pgid`; false once the group is gone. */
function signalGroup(pgid: number, signal: NodeJS.Signals): boolean {
  try {
    process.kill(-pgid, signal)

    return true
  } catch (cause) {
    // ESRCH: nothing left in the group, which is the goal.
    if (!errorMessage(cause, "").includes("ESRCH")) {
      console.error(`Could not stop process group ${pgid}: ${errorMessage(cause, "unknown error")}`)
    }

    return false
  }
}

/**
 * Starts an engine's ACP adapter in `cwd`, as web streams for the ACP client. It leads its own
 * process group (`detached`), so stopping it also ends the `codex`/`claude` processes it started.
 */
export function spawnAdapter(
  engine: RunnerEngine,
  cwd: string,
  env: Record<string, string> = {},
): RunningAdapter {
  const path = adapterPath(engine)

  if (!path) throw new Error(`${ADAPTERS[engine]} is not installed next to the runner`)

  mkdirSync(cwd, { recursive: true })

  const child = Bun.spawn([path], {
    cwd,
    env: { ...Bun.env, ...env },
    detached: true,
    stdin: "pipe",
    stdout: "pipe",
    // The adapter's own logs, straight to this terminal.
    stderr: "inherit",
  })

  groups.add(child.pid)

  const stdin = new WritableStream<Uint8Array>({
    async write(chunk) {
      await child.stdin.write(chunk)
      await child.stdin.flush()
    },
    async close() {
      await child.stdin.end()
    },
  })

  let stopped = false

  return {
    io: { stdin, stdout: child.stdout },
    stop: () => {
      if (stopped) return

      stopped = true

      const alive = signalGroup(child.pid, "SIGTERM")

      if (!alive) {
        groups.delete(child.pid)

        return
      }

      // A CLI that ignores SIGTERM still goes; unref so this timer never holds the runner open.
      setTimeout(() => {
        signalGroup(child.pid, "SIGKILL")
        groups.delete(child.pid)
      }, KILL_GRACE_MS).unref()
    },
  }
}

/** Ends every adapter group this runner started (SIGTERM, then SIGKILL): for the runner's exit. */
export async function stopAllAdapters(): Promise<void> {
  const live = [...groups].filter((pgid) => signalGroup(pgid, "SIGTERM"))

  if (live.length === 0) return

  await Bun.sleep(1500)

  for (const pgid of live) signalGroup(pgid, "SIGKILL")
}
