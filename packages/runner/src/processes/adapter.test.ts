import { expect, test } from "bun:test"
import { existsSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { setTimeout as sleep } from "node:timers/promises"

import type { RunnerLog } from "../log"
import { spawnAdapter, stopAllAdapters } from "./adapter"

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
