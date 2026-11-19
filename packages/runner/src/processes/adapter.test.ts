import { afterEach, expect, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import { pathToFileURL } from "node:url"

import type { RunnerLog } from "../log"
import { spawnAdapter, stopAllAdapters, stopLeftoverAdapters } from "./adapter"

const quiet: RunnerLog = { info: () => {}, error: () => {} }

/** Starts `script` as a fake adapter (run by this same runtime) in a fresh folder. */
function fakeAdapter(script: string): { dir: string; stop: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "kriyabot-adapter-"))
  const adapter = spawnAdapter(
    { command: process.execPath, args: ["-e", script], env: {} },
    dir,
    quiet,
  )

  return { dir, stop: adapter.stop }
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

  const started = Date.now()

  stop()
  await stopAllAdapters()

  expect(Date.now() - started).toBeLessThan(1500)
  expect(existsSync(join(dir, "term"))).toBe(false)
})

test("an adapter that ignores stdin gets SIGTERM on its pid alone, then its group gets SIGKILL", async () => {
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
}, 10_000)

/** Points the adapter records at a folder of this test's own, so the user's home is never touched. */
function useStateDir(dir: string): void {
  process.env["VEX_RUNNER_ADAPTERS_DIR"] = dir
}

afterEach(() => {
  delete process.env["VEX_RUNNER_ADAPTERS_DIR"]
})

/**
 * Starts a CLI the way a runner does and then dies without stopping it, as an OOM kill would. The
 * CLI is `detached`, so it outlives its runner and keeps working in the same folder. Returns the
 * CLI's pid.
 */
function runThenDie(state: string): { pid: number; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "vex-orphan-"))
  const moduleUrl = pathToFileURL(join(import.meta.dir, "adapter.ts")).href
  const cli = `
    const { writeFileSync } = require("node:fs")
    writeFileSync(${JSON.stringify(join(dir, "cli-pid"))}, String(process.pid))
    setInterval(() => {}, 1000)
  `
  const runner = `
    const { existsSync } = await import("node:fs")
    const { spawnAdapter } = await import(${JSON.stringify(moduleUrl)})
    spawnAdapter(
      { command: process.execPath, args: ["-e", ${JSON.stringify(cli)}], env: {} },
      ${JSON.stringify(dir)},
      { info() {}, error() {} },
    )
    const until = Date.now() + 5000
    while (!existsSync(${JSON.stringify(join(dir, "cli-pid"))}) && Date.now() < until) {
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
    process.exit(0)
  `
  const result = spawnSync(process.execPath, ["-e", runner], {
    env: { ...process.env, VEX_RUNNER_ADAPTERS_DIR: state },
    encoding: "utf8",
    timeout: 20_000,
  })

  expect(result.error).toBeUndefined()
  expect(result.status).toBe(0)

  return { pid: Number(readFileSync(join(dir, "cli-pid"), "utf8")), dir }
}

test("an adapter a killed runner left behind is ended before a turn of this runner starts", async () => {
  const state = mkdtempSync(join(tmpdir(), "vex-adapters-"))

  useStateDir(state)

  const { pid, dir } = runThenDie(state)
  const record = join(state, `${pid}.json`)

  try {
    expect(alive(pid)).toBe(true)
    expect(existsSync(record)).toBe(true)

    await stopLeftoverAdapters(quiet)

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
}, 30_000)

test("an adapter whose runner is still running is left to that runner", async () => {
  const state = mkdtempSync(join(tmpdir(), "vex-adapters-"))

  useStateDir(state)

  const { dir, stop } = fakeAdapter(`
    const { writeFileSync } = require("node:fs")
    writeFileSync("ready", String(process.pid))
    setInterval(() => {}, 1000)
  `)

  await waitForFile(join(dir, "ready"))

  const pid = Number(readFileSync(join(dir, "ready"), "utf8"))
  const record = join(state, `${pid}.json`)

  try {
    await stopLeftoverAdapters(quiet)

    expect(alive(pid)).toBe(true)
    expect(existsSync(record)).toBe(true)
  } finally {
    stop()
    await stopAllAdapters()

    rmSync(state, { recursive: true, force: true })
  }

  expect(existsSync(record)).toBe(false)
}, 30_000)
