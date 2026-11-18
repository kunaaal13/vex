import { expect, test } from "bun:test"
import { mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { hostname, tmpdir } from "node:os"
import { join } from "node:path"

import type { MessageBoxOptions } from "electron"

import {
  announceRunning,
  clearStaleLock,
  heldInstance,
  isProcessAlive,
  lockedPid,
} from "./single-instance"

const host = hostname()

function dataFolder(): string {
  return mkdtempSync(join(tmpdir(), "vex-single-instance-"))
}

test("a live instance refuses a second launch and says so", async () => {
  const folder = dataFolder()

  symlinkSync(`${host}-${process.pid + 1000}`, join(folder, "SingletonLock"))

  expect(heldInstance(folder, host, () => true)).toBe("running")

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

test("a lock naming a dead process is cleared, socket and all, and the launch continues", () => {
  const folder = dataFolder()

  // The three files Chromium leaves: the lock, the token, and the socket itself.
  const socket = Bun.listen({ unix: join(folder, "SingletonSocket"), socket: { data() {} } })

  symlinkSync(`${host}-43210`, join(folder, "SingletonLock"))
  symlinkSync("0123456789abcdef", join(folder, "SingletonCookie"))

  expect(heldInstance(folder, host, () => false)).toBe("stale")

  clearStaleLock(folder)
  socket.stop()

  expect(readdirSync(folder)).toEqual([])
})

test("a clean start is untouched: no lock, no message, nothing on disk", () => {
  const folder = dataFolder()

  expect(heldInstance(folder, host, () => false)).toBe("free")
  expect(readdirSync(folder)).toEqual([])

  rmSync(folder, { recursive: true, force: true })
})

test("a running instance keeps its files", () => {
  const folder = dataFolder()

  symlinkSync(`${host}-43211`, join(folder, "SingletonLock"))
  symlinkSync("0123456789abcdef", join(folder, "SingletonCookie"))

  expect(heldInstance(folder, host, () => true)).toBe("running")
  expect(readdirSync(folder).toSorted()).toEqual(["SingletonCookie", "SingletonLock"])
})

test("a lock this launch cannot judge is unknown, not stale", () => {
  const folder = dataFolder()

  symlinkSync("another-mac-43212", join(folder, "SingletonLock"))

  expect(heldInstance(folder, host, () => false)).toBe("unknown")

  const notASymlink = dataFolder()

  writeFileSync(join(notASymlink, "SingletonLock"), "")

  expect(heldInstance(notASymlink, host, () => false)).toBe("unknown")
  expect(readdirSync(notASymlink)).toEqual(["SingletonLock"])
})

test("a lock names its pid on this host only", () => {
  expect(lockedPid(`${host}-43213`, host)).toBe(43213)
  expect(lockedPid(`${host}-`, host)).toBeNull()
  expect(lockedPid(`${host}-43213abc`, host)).toBeNull()
  expect(lockedPid("another-mac-43213", host)).toBeNull()
  expect(lockedPid("", host)).toBeNull()
})

test("liveness asks the system without touching the process", () => {
  expect(isProcessAlive(process.pid)).toBe(true)
  expect(isProcessAlive(Number.MAX_SAFE_INTEGER)).toBe(false)
})
