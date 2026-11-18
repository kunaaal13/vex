import { expect, test } from "bun:test"
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs"
import { hostname, tmpdir } from "node:os"
import { join } from "node:path"

import type { MessageBoxOptions } from "electron"

import {
  announceRunning,
  chromiumLockIsStale,
  claimInstance,
  clearStaleChromiumLock,
  holdClaim,
  liveness,
  lockedPid,
  releaseClaim,
} from "./single-instance"

const host = hostname()

function dataFolder(): string {
  return mkdtempSync(join(tmpdir(), "vex-instance-"))
}

test("a clean start takes the folder and leaves Chromium's files alone", () => {
  const folder = dataFolder()

  expect(claimInstance(folder, host)).toEqual({ kind: "primary" })
  expect(chromiumLockIsStale(folder, host)).toBe(false)
  expect(readdirSync(folder)).toEqual(["vex-instance"])

  releaseClaim(folder)

  expect(readdirSync(folder)).toEqual([])
})

test("a launch whose process is gone is recovered, Chromium's lock and all", () => {
  const folder = dataFolder()

  // The state a crash leaves: our claim naming a dead pid, Chromium's three files beside it.
  const socket = Bun.listen({ unix: join(folder, "SingletonSocket"), socket: { data() {} } })

  symlinkSync(`${host}-43210`, join(folder, "SingletonLock"))
  symlinkSync("0123456789abcdef", join(folder, "SingletonCookie"))
  writeFileSync(join(folder, "vex-instance"), `${host}-43210\n`)

  expect(claimInstance(folder, host, () => "dead")).toEqual({ kind: "primary" })
  expect(chromiumLockIsStale(folder, host, () => "dead")).toBe(true)

  clearStaleChromiumLock(folder)
  socket.stop()

  expect(readdirSync(folder)).toEqual(["vex-instance"])
  expect(readFileSync(join(folder, "vex-instance"), "utf8").trim()).toBe(`${host}-${process.pid}`)
})

test("a live launch keeps the folder, its claim and Chromium's lock", async () => {
  const folder = dataFolder()
  const other = process.ppid

  symlinkSync(`${host}-${other}`, join(folder, "SingletonLock"))
  writeFileSync(join(folder, "vex-instance"), `${host}-${other}\n`)

  expect(claimInstance(folder, host)).toEqual({ kind: "held", pid: other })
  expect(chromiumLockIsStale(folder, host)).toBe(false)
  expect(readFileSync(join(folder, "vex-instance"), "utf8").trim()).toBe(`${host}-${other}`)
})

test("a claim this launch cannot judge is reported, never cleared", () => {
  const folder = dataFolder()

  writeFileSync(join(folder, "vex-instance"), `another-mac-43211\n`)

  expect(claimInstance(folder, host, () => "dead")).toMatchObject({ kind: "unknown" })
  expect(readFileSync(join(folder, "vex-instance"), "utf8").trim()).toBe("another-mac-43211")

  const damaged = dataFolder()

  mkdirSync(join(damaged, "vex-instance"))

  expect(claimInstance(damaged, host, () => "dead")).toMatchObject({ kind: "unknown" })
})

test("a claim whose process cannot be checked is reported, not treated as dead", () => {
  const folder = dataFolder()

  writeFileSync(join(folder, "vex-instance"), `${host}-43212\n`)

  expect(claimInstance(folder, host, () => "unknown")).toMatchObject({ kind: "unknown" })
  expect(readFileSync(join(folder, "vex-instance"), "utf8").trim()).toBe(`${host}-43212`)
})

test("holding the folder replaces a claim it inherited", () => {
  const folder = dataFolder()

  writeFileSync(join(folder, "vex-instance"), `another-mac-43213\n`)
  holdClaim(folder, host)

  expect(readFileSync(join(folder, "vex-instance"), "utf8").trim()).toBe(`${host}-${process.pid}`)
})

test("a lock names its pid on this host only", () => {
  expect(lockedPid(`${host}-43213`, host)).toBe(43213)
  expect(lockedPid(`my-dashed-${host}-43213`, host)).toBeNull()
  expect(lockedPid(`${host}-`, host)).toBeNull()
  expect(lockedPid(`${host}-43213abc`, host)).toBeNull()
  expect(lockedPid(`${host}-0`, host)).toBeNull()
  expect(lockedPid(`${host}-99999999999`, host)).toBeNull()
  expect(lockedPid("another-mac-43213", host)).toBeNull()
  expect(lockedPid("", host)).toBeNull()
})

test("liveness separates a live pid from one the system says is gone", () => {
  expect(liveness(process.pid)).toBe("alive")
  expect(liveness(2 ** 31 - 1)).toBe("dead")
})

test("a refusal says what happened and what to do next", async () => {
  const prompts: MessageBoxOptions[] = []

  await announceRunning({
    displayName: "Vex",
    showMessageBox: async (options) => {
      prompts.push(options)

      return { response: 0, checkboxChecked: false }
    },
  })

  expect(prompts).toEqual([
    {
      type: "info",
      buttons: ["OK"],
      message: "Vex is already running.",
      detail:
        "Use the window that is already open, or quit it from its menu, then open this again.",
    },
  ])
})
