import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { dirname, isAbsolute, join } from "node:path"
import { Readable, Writable } from "node:stream"
import { setTimeout as sleep } from "node:timers/promises"

import type { RunnerEngine } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, isObject, isOwnKeyOf, isString } from "@vex/core/utils/guards"
import { z } from "zod"

import type { RunnerLog } from "../log"
import { childEnvironment } from "./child-env"

/** The ACP adapter package each engine runs. */
export const ADAPTER_PACKAGES: Record<RunnerEngine, string> = {
  codex: "@agentclientprotocol/codex-acp",
  "claude-code": "@agentclientprotocol/claude-agent-acp",
}

/** The command a user installs for each runner engine. */
export const CLI_EXECUTABLES: Record<RunnerEngine, string> = {
  codex: "codex",
  "claude-code": "claude",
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

/** How long a group a dead runner left behind gets to end on SIGTERM before it is killed. */
const LEFTOVER_TERM_MS = 3000

/** How long that group then gets to disappear after SIGKILL. */
const LEFTOVER_KILL_MS = 2000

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

/** The kernel identity of the group leader and its owner when the adapter started. */
const LiveAdapter = z.object({
  pid: z.int().min(2),
  owner: z.int().min(2),
  started: z.string().min(1),
  ownerStarted: z.string().min(1),
})

function recordLive(dir: string, pid: number): string {
  const child = processIdentity(pid)
  const owner = processIdentity(process.pid)

  if (!child || child.group !== pid || !owner) throw new Error("Could not identify the adapter")

  const file = join(dir, `${pid}.json`)
  const pending = `${file}.${process.pid}.tmp`

  mkdirSync(dir, { recursive: true, mode: 0o700 })
  writeFileSync(
    pending,
    JSON.stringify({
      pid,
      owner: process.pid,
      started: child.started,
      ownerStarted: owner.started,
    }),
    { mode: 0o600 },
  )
  renameSync(pending, file)

  return file
}

function forgetLive(file: string, log: RunnerLog): void {
  try {
    rmSync(file, { force: true })
  } catch (cause) {
    log.error(`Could not clear adapter record: ${errorMessage(cause, "unknown error")}`)
  }
}

/** A started ACP adapter: its streams for the ACP client, and how to stop it with its children. */
export interface RunningAdapter {
  io: { stdin: WritableStream<Uint8Array>; stdout: ReadableStream<Uint8Array> }
  /**
   * Ends the adapter and its whole process group (the CLI it spawned included), gently first: see
   * `shutDown`. Resolves once it has stopped; safe to call twice.
   */
  stop: () => Promise<void>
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
  "win32-arm64": { pkg: "@openai/codex-win32-arm64", triple: "aarch64-pc-windows-msvc" },
  "win32-x64": { pkg: "@openai/codex-win32-x64", triple: "x86_64-pc-windows-msvc" },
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
    join("vendor", target.triple, "bin", process.platform === "win32" ? "codex.exe" : "codex"),
  )
}

/** The Claude Code binary claude-agent-acp ships (the Agent SDK's platform package), or null. */
export function findClaudeBinary(adapterScript: string): string | null {
  const platform = `claude-agent-sdk-${process.platform}-${process.arch}`

  return findBeside(
    adapterScript,
    ["@anthropic-ai", "claude-agent-sdk"],
    platform,
    process.platform === "win32" ? "claude.exe" : "claude",
  )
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
  } catch (cause) {
    return hasKey(cause, "code") && cause.code === "EPERM"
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

/** Windows can stop an owned process tree while its parent is still alive. */
function stopWindowsTree(child: ChildProcess, pid: number, log: RunnerLog): void {
  if (exited(child)) return

  const killer = spawn("taskkill.exe", ["/pid", String(pid), "/t", "/f"], {
    stdio: "ignore",
    windowsHide: true,
  })
  const fallback = () => {
    if (exited(child)) return

    log.error(`Could not stop the Windows adapter tree for ${pid}; stopping the adapter.`)
    child.kill()
  }

  killer.once("error", fallback)
  killer.once("exit", (code) => {
    if (code !== 0) fallback()
  })
}

/** Waits until group `pgid` is empty or `deadline` (epoch ms) passes. */
async function groupEmptyBy(pgid: number, deadline: number): Promise<void> {
  while (groupAlive(pgid) && Date.now() < deadline) {
    await sleep(GROUP_POLL_MS)
  }
}

/**
 * Ends an adapter without cutting off a write in progress: closes its stdin and waits for a clean
 * exit, then SIGTERMs the adapter's pid alone, and only at the end SIGKILLs the whole group, so a
 * CLI's child (Claude Code's `security` saving a rotated token) gets to finish, and no orphan stays.
 */
async function shutDown(
  child: ChildProcess,
  pid: number,
  log: RunnerLog,
  record: string | null,
): Promise<void> {
  const deadline = Date.now() + STDIN_GRACE_MS + TERM_GRACE_MS

  child.stdin?.end()

  const clean = await exitWithin(child, STDIN_GRACE_MS)

  if (process.platform === "win32") {
    if (!clean) {
      stopWindowsTree(child, pid, log)
      await exitWithin(child, TERM_GRACE_MS)
    }

    groups.delete(pid)

    return
  }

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

  if (record) forgetLive(record, log)
}

/** Process group and start time survive exec and distinguish most PID reuse. */
function processIdentity(pid: number): { group: number; started: string } | null {
  try {
    if (process.platform === "linux") {
      const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8").trim()
      const stat = readFileSync(`/proc/${pid}/stat`, "utf8")
      const fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ")
      const started = fields[19]

      return started ? { group: Number(fields[2]), started: `${boot}:${started}` } : null
    }

    const fields = execFileSync("ps", ["-o", "pgid=", "-o", "lstart=", "-p", String(pid)], {
      encoding: "utf8",
      env: { LC_ALL: "C", TZ: "UTC" },
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()
    const separator = fields.indexOf(" ")

    return separator > 0
      ? { group: Number(fields.slice(0, separator)), started: fields.slice(separator + 1).trim() }
      : null
  } catch {
    return null
  }
}

/** Ends a group nobody owns any more, the way a stop does: SIGTERM, a wait, then SIGKILL. */
async function endGroup(pgid: number, started: string, log: RunnerLog): Promise<boolean> {
  signalGroup(pgid, "SIGTERM", log)
  await groupEmptyBy(pgid, Date.now() + LEFTOVER_TERM_MS)

  if (!groupAlive(pgid)) return true

  const leader = processIdentity(pgid)

  if (leader && (leader.group !== pgid || leader.started !== started)) return true

  signalGroup(pgid, "SIGKILL", log)
  await groupEmptyBy(pgid, Date.now() + LEFTOVER_KILL_MS)

  return !groupAlive(pgid)
}

/** Clears orphaned groups for this runner before it reconnects. Reports when cleanup cannot be proved. */
export async function stopLeftoverAdapters(dir: string, log: RunnerLog): Promise<boolean> {
  if (process.platform === "win32") return false

  try {
    let clear = true

    for (const name of readdirSync(dir)) {
      if (!/^\d+\.json$/u.test(name)) continue

      const file = join(dir, name)
      const value: unknown = JSON.parse(readFileSync(file, "utf8"))
      const parsed = LiveAdapter.safeParse(value)

      if (!parsed.success || name !== `${parsed.data.pid}.json`) {
        clear = false
        continue
      }

      const { pid, owner, started, ownerStarted } = parsed.data

      if (processIdentity(owner)?.started === ownerStarted) continue

      if (groupAlive(pid)) {
        const leader = processIdentity(pid)

        // A live group without its original leader cannot be identified safely.
        if (!leader) {
          clear = false
          continue
        }

        if (leader.group === pid && leader.started === started) {
          log.info(`Ending adapter ${pid}, left behind by a runner that stopped`)
          const ended = await endGroup(pid, started, log)

          if (!ended) {
            clear = false
            continue
          }
        }
      }

      forgetLive(file, log)
    }

    return clear
  } catch (cause) {
    if (hasKey(cause, "code") && cause.code === "ENOENT") return !existsSync(dir)

    log.error(`Could not inspect adapter records: ${errorMessage(cause, "unknown error")}`)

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
  stateDir?: string,
): RunningAdapter {
  mkdirSync(cwd, { recursive: true })

  const child = spawn(launch.command, launch.args, {
    cwd,
    env: childEnvironment(process.env, { ...launch.env, ...env }),
    detached: process.platform !== "win32",
    stdio: ["pipe", "pipe", "pipe"],
  })

  const pid = child.pid

  if (pid === undefined) throw new Error(`Could not start ${launch.command}`)

  let record: string | null = null
  let stopping: Promise<void> | null = null

  const stop = (): Promise<void> => {
    stopping ??= shutDown(child, pid, log, record)

    return stopping
  }

  // The adapter's own logs, into the runner's log.
  child.stderr.setEncoding("utf8")
  child.stderr.on("data", (chunk: string) => log.info(chunk.trimEnd()))
  child.on("error", (cause) => log.error(`Adapter error: ${errorMessage(cause, "unknown error")}`))
  // Closing stdin on an adapter that already exited is EPIPE, which needs no handling.
  child.stdin.on("error", () => {})
  groups.set(pid, stop)

  if (stateDir && process.platform !== "win32") {
    try {
      record = recordLive(stateDir, pid)
    } catch (cause) {
      signalGroup(pid, "SIGKILL", log)
      void stop()

      throw new Error("Could not record the running adapter.", { cause })
    }
  }

  return {
    io: {
      stdin: Writable.toWeb(child.stdin),
      // SAFETY: stdout keeps no encoding (only stderr gets `setEncoding`), so it yields Buffers,
      // which are Uint8Arrays.
      stdout: Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>,
    },
    stop,
    terminate: () => {
      if (groups.has(pid)) {
        if (process.platform === "win32") stopWindowsTree(child, pid, log)
        else signalGroup(pid, "SIGKILL", log)
      }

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
export function scriptLauncher(
  from: string = import.meta.dirname,
  findExecutable: (name: string) => string | null = () => null,
): AdapterLauncher {
  return (engine) => {
    const script = findAdapterScript(engine, from)

    if (!script) return null

    const env: Record<string, string> = {}
    const installed = findExecutable(CLI_EXECUTABLES[engine])

    if (engine === "codex") {
      const binary = installed && isAbsolute(installed) ? installed : findCodexBinary(script)

      if (binary) env.CODEX_PATH = binary
      else if (process.platform === "win32") return null
    } else if (installed && isAbsolute(installed)) {
      env.CLAUDE_CODE_EXECUTABLE = installed
    }

    if (process.platform !== "win32") return { command: script, args: [], env }

    return { command: "node.exe", args: [script], env }
  }
}
