import { type ChildProcess, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs"
import { dirname, join } from "node:path"
import { Readable, Writable } from "node:stream"
import { setTimeout as sleep } from "node:timers/promises"

import type { RunnerEngine } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import { isObject, isOwnKeyOf, isString } from "@vex/core/utils/guards"

import type { RunnerLog } from "../log"
import { childEnvironment } from "./child-env"

/** The ACP adapter package each engine runs. */
export const ADAPTER_PACKAGES: Record<RunnerEngine, string> = {
  codex: "@agentclientprotocol/codex-acp",
  "claude-code": "@agentclientprotocol/claude-agent-acp",
}

/**
 * How long a stopped adapter gets to exit on its own once its stdin closes. Claude Code saves a
 * rotated OAuth token through a `security` child; a signal mid-write can leave a spent token.
 */
const STDIN_GRACE_MS = 1500

/** How long the adapter (its pid only) then gets to exit on SIGTERM before its group gets SIGKILL. */
const TERM_GRACE_MS = 2000

/** How often a stopping adapter's group is checked for processes still running. */
const GROUP_POLL_MS = 100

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

/**
 * Adapters started and not yet fully ended, by process group, each with how to end it (started
 * once), so the runner can end them all when it exits.
 */
const groups = new Map<number, () => Promise<void>>()

/** A started ACP adapter: its streams for the ACP client, and how to stop it with its children. */
export interface RunningAdapter {
  io: { stdin: WritableStream<Uint8Array>; stdout: ReadableStream<Uint8Array> }
  /**
   * Ends the adapter and its whole process group (the CLI it spawned included), gently first: see
   * `shutDown`. Returns at once; safe to call twice.
   */
  stop: () => void
  /** Kill the whole process group on revocation or lease expiry. */
  terminate: () => void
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

/** Codex's platform package for this computer (`@openai/codex-<os>-<cpu>`) and its target triple. */
const CODEX_TARGETS = {
  "darwin-arm64": { pkg: "@openai/codex-darwin-arm64", triple: "aarch64-apple-darwin" },
  "darwin-x64": { pkg: "@openai/codex-darwin-x64", triple: "x86_64-apple-darwin" },
  "linux-arm64": { pkg: "@openai/codex-linux-arm64", triple: "aarch64-unknown-linux-musl" },
  "linux-x64": { pkg: "@openai/codex-linux-x64", triple: "x86_64-unknown-linux-musl" },
} satisfies Record<string, { pkg: string; triple: string }>

/**
 * A file inside a platform package that sits beside `anchor` (flat installs, or Bun's store where
 * it is linked next to the real `anchor`), searched up from the adapter script's real location.
 */
function findBeside(
  adapterScript: string,
  anchor: readonly [scope: string, name: string],
  platformPackage: string,
  file: string,
): string | null {
  for (let dir = dirname(realpathSync(adapterScript)); dir !== dirname(dir); dir = dirname(dir)) {
    const scope = join(dir, "node_modules", anchor[0])
    const flat = join(scope, platformPackage, file)

    if (existsSync(flat)) return flat

    const anchored = join(scope, anchor[1])

    if (!existsSync(anchored)) continue

    const beside = join(dirname(realpathSync(anchored)), platformPackage, file)

    if (existsSync(beside)) return beside
  }

  return null
}

/**
 * The native `codex` binary that codex-acp's own `@openai/codex` would run, or null. Given to
 * codex-acp as `CODEX_PATH`, Codex then needs no Node.
 */
export function findCodexBinary(adapterScript: string): string | null {
  const platform = `${process.platform}-${process.arch}`

  if (!isOwnKeyOf(CODEX_TARGETS, platform)) return null

  const target = CODEX_TARGETS[platform]

  const name = target.pkg.split("/")[1] ?? ""

  return findBeside(
    adapterScript,
    ["@openai", "codex"],
    name,
    join("vendor", target.triple, "bin", "codex"),
  )
}

/** The Claude Code binary claude-agent-acp ships (the Agent SDK's platform package), or null. */
export function findClaudeBinary(adapterScript: string): string | null {
  const platform = `claude-agent-sdk-${process.platform}-${process.arch}`

  return findBeside(adapterScript, ["@anthropic-ai", "claude-agent-sdk"], platform, "claude")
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

/** True while any process is left in group `pgid` (signal 0 only checks). */
function groupAlive(pgid: number): boolean {
  try {
    process.kill(-pgid, 0)

    return true
  } catch {
    return false
  }
}

/** True once `child` has exited (or been killed). */
function exited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null
}

/** Waits up to `ms` for `child` to exit; true when it did. The timer never holds the runner open. */
function exitWithin(child: ChildProcess, ms: number): Promise<boolean> {
  if (exited(child)) return Promise.resolve(true)

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.off("exit", onExit)
      resolve(false)
    }, ms)

    timer.unref()

    function onExit(): void {
      clearTimeout(timer)
      resolve(true)
    }

    child.once("exit", onExit)
  })
}

/** Waits until group `pgid` is empty or `deadline` (epoch ms) passes. */
async function groupEmptyBy(pgid: number, deadline: number): Promise<void> {
  while (groupAlive(pgid) && Date.now() < deadline) {
    await sleep(GROUP_POLL_MS, undefined, { ref: false })
  }
}

/**
 * Ends an adapter without cutting off a write in progress: closes its stdin and waits for a clean
 * exit, then SIGTERMs the adapter's pid alone, and only at the end SIGKILLs the whole group, so a
 * CLI's child (Claude Code's `security` saving a rotated token) gets to finish, and no orphan stays.
 */
async function shutDown(child: ChildProcess, pid: number, log: RunnerLog): Promise<void> {
  const deadline = Date.now() + STDIN_GRACE_MS + TERM_GRACE_MS

  child.stdin?.end()

  const clean = await exitWithin(child, STDIN_GRACE_MS)

  if (!clean) {
    try {
      process.kill(pid, "SIGTERM")
    } catch (cause) {
      log.error(`Could not stop adapter ${pid}: ${errorMessage(cause, "unknown error")}`)
    }

    await exitWithin(child, TERM_GRACE_MS)
  }

  // The adapter is gone; give what it started until the deadline to finish too.
  await groupEmptyBy(pid, deadline)
  signalGroup(pid, "SIGKILL", log)
  groups.delete(pid)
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
    env: childEnvironment(process.env, { ...launch.env, ...env }),
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  })

  const pid = child.pid

  if (pid === undefined) throw new Error(`Could not start ${launch.command}`)

  let stopping: Promise<void> | null = null

  const stop = (): Promise<void> => {
    stopping ??= shutDown(child, pid, log)

    return stopping
  }

  groups.set(pid, stop)

  // The adapter's own logs, into the runner's log.
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (chunk: string) => log.info(chunk.trimEnd()))
  child.on("error", (cause) => log.error(`Adapter error: ${errorMessage(cause, "unknown error")}`))
  // Closing stdin on an adapter that already exited is EPIPE, which needs no handling.
  child.stdin.on("error", () => {})

  return {
    io: {
      stdin: Writable.toWeb(child.stdin),
      // SAFETY: stdout keeps no encoding (only stderr gets `setEncoding`), so it yields Buffers,
      // which are Uint8Arrays.
      stdout: Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    },
    stop: () => void stop(),
    terminate: () => {
      if (groups.has(pid)) signalGroup(pid, "SIGKILL", log)

      void stop()
    },
  }
}

/**
 * Ends every adapter this runner started, the same gentle way as `stop` (stdin, SIGTERM, then
 * SIGKILL for the group): for the runner's exit. Resolves once all are gone.
 */
export async function stopAllAdapters(): Promise<void> {
  await Promise.all([...groups.values()].map((stop) => stop()))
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
