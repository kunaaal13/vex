import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

import { prepareServiceLog } from "./service"

const dir = mkdtempSync(join(tmpdir(), "vex-runner-log-"))

afterAll(() => rmSync(dir, { recursive: true, force: true }))

/**
 * The file is owner-only. Windows has no POSIX mode bits (it reports 0666 whatever chmod set), and
 * the private log guards launchd's log on macOS, so there is nothing to check there.
 */
function expectPrivate(file: string): void {
  if (process.platform === "win32") return

  expect(statSync(file).mode & 0o777).toBe(0o600)
}

test("the service log is created private before launchd writes to it", () => {
  const file = join(dir, "new", "runner.log")

  prepareServiceLog(file)

  expectPrivate(file)
})

test("a world-readable log is made private, and a large one is moved aside", () => {
  const file = join(dir, "runner.log")

  writeFileSync(file, "x".repeat(6 * 1024 * 1024), { mode: 0o644 })
  prepareServiceLog(file)

  expectPrivate(file)
  expect(statSync(file).size).toBe(0)
  expect(readFileSync(join(dir, "runner.old.log")).byteLength).toBe(6 * 1024 * 1024)
  expectPrivate(join(dir, "runner.old.log"))
})
