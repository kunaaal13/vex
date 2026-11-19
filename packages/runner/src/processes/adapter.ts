import { type ChildProcess, execFileSync, spawn } from "node:child_process"
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join } from "node:path"
import { Readable, Writable } from "node:stream"
import { setTimeout as sleep } from "node:timers/promises"

import type { RunnerEngine } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import { isNumber, isObject, isOwnKeyOf, isString } from "@vex/core/utils/guards"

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

/** An adapter on disk: what a runner that starts again reads to find what its predecessor left. */
interface LiveAdapter {
  /** The adapter's pid, which also leads its own process group. */
  pid: number
  /** The runner that started it: while that process runs, the group is its to end. */
  owner: number
  /** The program that was started, so a pid the system reused is not mistaken for it. */
  command: string
  /**
   * The interpreter a `#!` line hands a script to, so the system reports `node <script>` instead of
   * the script: the program `ps` must show beside the command for the record to still be the one
   * started. Absent when the command is a program in its own right.
   */
  interpreter?: string
}

/**
 * Where records of live adapters are kept: `~/.vex/runner/adapters`, one file per adapter, so two
 * runners on one computer never write the same record. `VEX_RUNNER_ADAPTERS_DIR` moves it aside
 * for a test.
 */
function stateDir(): string {
  return process.env["VEX_RUNNER_ADAPTERS_DIR"] ?? join(homedir(), ".vex", "runner", "adapters")
}

function recordOf(pid: number): string {
  return join(stateDir(), `${pid}.json`)
}

/** Writes an adapter's record, so a runner killed outright can be cleaned up by the next one. */
function recordLive(adapter: LiveAdapter, log: RunnerLog): void {
  try {
    // The records hold pids and paths a runner reads back, and nothing else: owner-only, like the
    // files in it.
    mkdirSync(stateDir(), { recursive: true, mode: 0o700 })
    writeFileSync(recordOf(adapter.pid), JSON.stringify(adapter), { mode: 0o600 })
  } catch (cause) {
    // A runner that cannot write the record still runs turns; it only loses that cleanup.
    log.error(`Could not record adapter ${adapter.pid}: ${errorMessage(cause, "unknown error")}`)
  }
}

function forgetLive(pid: number): void {
  rmSync(recordOf(pid), { force: true })
}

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
  forgetLive(pid)
}

/** True while process `pid` runs. */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

/** The command line a live process runs, or null when the system will not say. */
function commandLineOf(pid: number): string | null {
  try {
    const line = execFileSync("ps", ["-o", "command=", "-p", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim()

    return line === "" ? null : line
  } catch {
    return null
  }
}

/**
 * The interpreter a script's `#!` line hands it to (`node` for `#!/usr/bin/env node`), or null when
 * `program` is not a script with one. Reads a few bytes, so a large binary costs nothing.
 */
function shebangInterpreter(program: string): string | null {
  let opening: string

  try {
    const fd = openSync(program, "r")

    try {
      const buffer = Buffer.alloc(256)

      opening = buffer.toString("utf8", 0, readSync(fd, buffer, 0, buffer.length, 0))
    } finally {
      closeSync(fd)
    }
  } catch {
    return null
  }

  if (!opening.startsWith("#!")) return null

  const line = opening.slice(2).split("\n", 1)[0] ?? ""
  const words = line.trim().split(/\s+/u)
  const [head = ""] = words
  // `env` and its flags (`-S`) only name the interpreter that really runs: the first word after
  // them is the program the system reports.
  const named =
    basename(head) === "env"
      ? (words.find((word, at) => at > 0 && !word.startsWith("-")) ?? "")
      : head

  return named === "" ? null : basename(named)
}

/**
 * Whether the pid still runs the program the record names, rather than one the system reused. A
 * script started by its `#!` line is reported as its interpreter with the script as the first
 * argument (`node /path/adapter-cli.js`), so that is matched there, never as the program itself.
 */
function stillThatProgram(record: LiveAdapter): boolean {
  const line = commandLineOf(record.pid)

  if (line === null) return false

  const argv = line.split(/\s+/u)
  const program = argv[0] ?? ""

  if (program === record.command || basename(program) === basename(record.command)) return true

  if (record.interpreter === undefined) return false

  // The script must be what the interpreter runs, not a path in some later argument of a process
  // that merely mentions it: only a reused pid looks like that.
  return basename(program) === record.interpreter && argv[1] === record.command
}

/** Ends a group nobody owns any more, the way a stop does: SIGTERM, a wait, then SIGKILL. */
async function endGroup(pgid: number, log: RunnerLog): Promise<void> {
  signalGroup(pgid, "SIGTERM", log)
  await groupEmptyBy(pgid, Date.now() + LEFTOVER_TERM_MS)
  signalGroup(pgid, "SIGKILL", log)
  await groupEmptyBy(pgid, Date.now() + LEFTOVER_KILL_MS)
}

/** Reads the records on disk; a broken one is deleted rather than left to be read again. */
function recordsOnDisk(log: RunnerLog): { adapter: LiveAdapter; file: string }[] {
  let entries: string[]

  try {
    entries = readdirSync(stateDir())
  } catch {
    return []
  }

  const records: { adapter: LiveAdapter; file: string }[] = []

  for (const file of entries.map((entry) => join(stateDir(), entry))) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"))
      const record = isObject(parsed) ? parsed : null
      const pid = record ? Number(record["pid"]) : Number.NaN

      if (
        !record ||
        !Number.isInteger(pid) ||
        !isString(record["command"]) ||
        !isNumber(record["owner"])
      ) {
        rmSync(file, { force: true })
        continue
      }

      const adapter: LiveAdapter = { pid, owner: record["owner"], command: record["command"] }

      if (isString(record["interpreter"])) adapter.interpreter = record["interpreter"]

      records.push({ adapter, file })
    } catch (cause) {
      log.error(`Could not read ${file}: ${errorMessage(cause, "unknown error")}`)
      rmSync(file, { force: true })
    }
  }

  return records
}

/**
 * Ends the adapter groups a runner that was killed outright left behind — an OOM kill takes the
 * runner and leaves the CLI it started `detached`, working in the same folder — so a turn of this
 * runner never shares a folder with a CLI nothing is watching. A record is adopted only when its
 * process still is the program recorded and the runner that started it is gone: a second runner on
 * the same computer keeps its own, and a pid the system reused is not touched.
 */
export async function stopLeftoverAdapters(log: RunnerLog): Promise<void> {
  // Windows has no process group to signal, so a leftover CLI there cannot be reached this way.
  if (process.platform === "win32") return

  for (const { adapter, file } of recordsOnDisk(log)) {
    // Its runner still runs: that turn is live, or being stopped by the runner that owns it.
    if (processAlive(adapter.owner)) continue

    if (!groupAlive(adapter.pid) || !stillThatProgram(adapter)) {
      rmSync(file, { force: true })
      continue
    }

    log.info(`Ending adapter ${adapter.pid}, left behind by a runner that stopped`)
    await endGroup(adapter.pid, log)
    rmSync(file, { force: true })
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

  const record: LiveAdapter = { pid, owner: process.pid, command: launch.command }
  const interpreter = shebangInterpreter(launch.command)

  if (interpreter !== null) record.interpreter = interpreter

  groups.set(pid, stop)
  recordLive(record, log)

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
