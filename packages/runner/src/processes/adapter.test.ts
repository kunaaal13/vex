import { expect, test } from "bun:test"
import { spawn, spawnSync } from "node:child_process"
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { pathToFileURL } from "node:url"

import type { RunnerLog } from "../log"
import { spawnAdapter, stopAllAdapters, stopLeftoverAdapters } from "./adapter"

const quiet: RunnerLog = { info: () => {}, error: () => {} }

/**
 * Process groups, POSIX signals, owner-only modes and leftover cleanup exist only off Windows. There
 * the runner ends an adapter's tree with taskkill and `stopLeftoverAdapters` reports it cannot prove
 * cleanup, so these cases do not apply.
 */
const posixTest = test.skipIf(process.platform === "win32")

/** Starts `script` as a fake adapter (run by this same runtime) in a fresh folder. */
function fakeAdapter(script: string, state?: string): { dir: string; stop: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "kriyabot-adapter-"))
  const adapter = spawnAdapter(
    { command: process.execPath, args: ["-e", script], env: {} },
    dir,
    quiet,
    {},
    state,
  )

  return { dir, stop: () => void adapter.stop() }
}

/** True while process `pid` runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

/** Waits until `file` exists, so a fake adapter has finished starting. */
async function waitForFile(file: string): Promise<void> {
  while (!existsSync(file)) await sleep(20)
}

test("an adapter that exits when its stdin closes is never signalled", async () => {
  const { dir, stop } = fakeAdapter(`
    const { writeFileSync } = require("node:fs")
    process.on("SIGTERM", () => { writeFileSync("term", "1"); process.exit(0) })
    process.stdin.on("end", () => process.exit(0))
    process.stdin.resume()
    writeFileSync("ready", "1")
  `)

  await waitForFile(join(dir, "ready"))

  stop()
  await stopAllAdapters()

  expect(existsSync(join(dir, "term"))).toBe(false)
})

posixTest(
  "an adapter that ignores stdin gets SIGTERM on its pid alone, then its group gets SIGKILL",
  async () => {
    const { dir, stop } = fakeAdapter(`
    const { spawn } = require("node:child_process")
    const { writeFileSync } = require("node:fs")
    const child = spawn(process.execPath, ["-e", \`
      require("node:process").on("SIGTERM", () => require("node:fs").writeFileSync("child-term", "1"))
      setInterval(() => {}, 1000)
    \`], { stdio: "ignore" })
    process.on("SIGTERM", () => writeFileSync("term", "1"))
    writeFileSync("child", String(child.pid))
    setInterval(() => {}, 1000)
    setTimeout(() => writeFileSync("ready", "1"), 200)
  `)

    await waitForFile(join(dir, "ready"))

    const child = Number(readFileSync(join(dir, "child"), "utf8"))

    stop()
    await stopAllAdapters()

    expect(readFileSync(join(dir, "term"), "utf8")).toBe("1")
    expect(existsSync(join(dir, "child-term"))).toBe(false)
    await sleep(100)
    expect(alive(child)).toBe(false)
  },
  10_000,
)

/**
 * Starts a CLI the way a runner does and then dies without stopping it, as an OOM kill would. The
 * CLI is `detached`, so it outlives its runner and keeps working in the same folder. Returns the
 * CLI's pid.
 *
 * The runner starts the adapter's script itself, so its `#!` line picks the interpreter and the
 * system reports the CLI as `node <script>`: the sweep has to recognise that, not just a command
 * that is its own program.
 */
function runThenDie(state: string): { pid: number; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "vex-orphan-"))
  const moduleUrl = pathToFileURL(join(import.meta.dir, "adapter.ts")).href
  const script = join(dir, "adapter cli.js")
  const cli = `
    const { writeFileSync } = require("node:fs")
    writeFileSync(${JSON.stringify(join(dir, "cli-pid"))}, String(process.pid))
    setInterval(() => {}, 1000)
  `

  writeFileSync(script, `#!/usr/bin/env node\n${cli}`, { mode: 0o755 })
  const runner = `
    const { existsSync } = await import("node:fs")
    const { spawnAdapter } = await import(${JSON.stringify(moduleUrl)})
    spawnAdapter(
      { command: ${JSON.stringify(script)}, args: [], env: {} },
      ${JSON.stringify(dir)},
      { info() {}, error() {} },
      {},
      ${JSON.stringify(state)},
    )
    const until = Date.now() + 5000
    while (!existsSync(${JSON.stringify(join(dir, "cli-pid"))}) && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    process.exit(0)
  `
  const result = spawnSync(process.execPath, ["-e", runner], {
    encoding: "utf8",
    timeout: 20_000,
  })

  expect(result.error).toBeUndefined()
  expect(result.status).toBe(0)

  return { pid: Number(readFileSync(join(dir, "cli-pid"), "utf8")), dir }
}

posixTest(
  "adapter records live in a folder only their owner can read",
  async () => {
    const state = join(mkdtempSync(join(tmpdir(), "vex-adapters-")), "adapters")

    const { dir, stop } = fakeAdapter(
      `
    const { writeFileSync } = require("node:fs")
    writeFileSync("ready", "1")
    setInterval(() => {}, 1000)
  `,
      state,
    )

    await waitForFile(join(dir, "ready"))

    try {
      expect(statSync(state).mode & 0o777).toBe(0o700)
      expect(statSync(join(state, readdirSync(state)[0] ?? "")).mode & 0o777).toBe(0o600)
    } finally {
      stop()
      await stopAllAdapters()

      rmSync(dirname(state), { recursive: true, force: true })
    }
  },
  15_000,
)

posixTest(
  "an adapter a killed runner left behind is ended before a turn of this runner starts",
  async () => {
    const state = mkdtempSync(join(tmpdir(), "vex-adapters-"))

    const { pid, dir } = runThenDie(state)
    const record = join(state, `${pid}.json`)

    try {
      expect(alive(pid)).toBe(true)
      expect(existsSync(record)).toBe(true)

      await stopLeftoverAdapters(state, quiet)

      expect(alive(pid)).toBe(false)
      expect(existsSync(record)).toBe(false)
    } finally {
      try {
        process.kill(-pid, "SIGKILL")
      } catch {
        // Already gone, which is what the sweep is for.
      }

      rmSync(state, { recursive: true, force: true })
      rmSync(dir, { recursive: true, force: true })
    }
  },
  30_000,
)

posixTest(
  "an adapter whose runner is still running is left to that runner",
  async () => {
    const state = mkdtempSync(join(tmpdir(), "vex-adapters-"))

    const { dir, stop } = fakeAdapter(
      `
    const { writeFileSync } = require("node:fs")
    writeFileSync("ready", String(process.pid))
    setInterval(() => {}, 1000)
  `,
      state,
    )

    await waitForFile(join(dir, "ready"))

    const pid = Number(readFileSync(join(dir, "ready"), "utf8"))
    const record = join(state, `${pid}.json`)

    try {
      await stopLeftoverAdapters(state, quiet)

      expect(alive(pid)).toBe(true)
      expect(existsSync(record)).toBe(true)
    } finally {
      stop()
      await stopAllAdapters()

      rmSync(state, { recursive: true, force: true })
    }

    expect(existsSync(record)).toBe(false)
  },
  30_000,
)

/** A pid that was a process and is not one any more, as the runner of a stale record would be. */
function deadPid(): number {
  return spawnSync(process.execPath, ["-e", ""], { encoding: "utf8" }).pid ?? 0
}

posixTest(
  "a newer process using an adapter's old PID is never signalled",
  async () => {
    const state = mkdtempSync(join(tmpdir(), "vex-adapters-"))

    const dir = mkdtempSync(join(tmpdir(), "vex-unrelated-"))
    const script = join(dir, "adapter-cli.js")
    const program = join(dir, "other.js")

    writeFileSync(script, "#!/usr/bin/env node\nsetInterval(() => {}, 1000)\n", { mode: 0o755 })
    writeFileSync(
      program,
      `const { writeFileSync } = require("node:fs")
    writeFileSync("ready", String(process.pid))
    setInterval(() => {}, 1000)
  `,
    )

    // A stale record points to the other process group but carries an older start time.
    const unrelated = spawn(process.execPath, [program, script], {
      cwd: dir,
      detached: true,
      stdio: "ignore",
    })
    const pid = unrelated.pid ?? 0
    const record = join(state, `${pid}.json`)

    try {
      await waitForFile(join(dir, "ready"))

      writeFileSync(
        record,
        JSON.stringify({
          pid,
          owner: deadPid(),
          started: "older start",
          ownerStarted: "older owner start",
        }),
      )

      await stopLeftoverAdapters(state, quiet)

      expect(alive(pid)).toBe(true)
      expect(existsSync(record)).toBe(false)
    } finally {
      try {
        process.kill(-pid, "SIGKILL")
      } catch {
        // Already gone, which this test asserts it is not.
      }

      rmSync(state, { recursive: true, force: true })
      rmSync(dir, { recursive: true, force: true })
    }
  },
  30_000,
)
