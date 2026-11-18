/**
 * Chromium keeps one instance per data folder with `SingletonLock`, a symlink to `<hostname>-<pid>`
 * beside `SingletonSocket` and `SingletonCookie`. A crash or a force quit leaves them naming a pid
 * that is gone, and `requestSingleInstanceLock()` then answers false forever: the app quits with no
 * window and nothing written, which reads as the app being broken. So this decides what the files
 * mean before the lock is asked for, and clears them when the process they name has died.
 */
import { lstatSync, readlinkSync, rmSync } from "node:fs"
import { join } from "node:path"

import { isInteger } from "@vex/core/shared/guards"
import type { MessageBoxOptions, MessageBoxReturnValue } from "electron"

/** The instance a data folder already answers to, as far as this launch can tell. */
export type HeldInstance = "free" | "stale" | "running" | "unknown"

const LOCK = "SingletonLock"

/** What Chromium leaves behind: the lock, the socket it guards, and the token that socket accepts. */
const LOCK_FILES = [LOCK, "SingletonCookie", "SingletonSocket"] as const

/**
 * The pid a lock names, or null when it names something this launch cannot judge: another
 * computer's lock in a shared home directory, or a file that is not the symlink Chromium writes.
 */
export function lockedPid(target: string, host: string): number | null {
  if (!target.startsWith(`${host}-`)) return null

  const pid = Number(target.slice(host.length + 1))

  return isInteger(pid) && pid > 0 ? pid : null
}

/** What the lock in `folder` means: nobody holds it, a live process holds it, or it is unreadable. */
export function heldInstance(
  folder: string,
  host: string,
  isAlive: (pid: number) => boolean,
): HeldInstance {
  const lock = join(folder, LOCK)

  let target: string

  try {
    target = readlinkSync(lock)
  } catch {
    // The lock is a symlink, so `existsSync` would follow it to a target that never exists and
    // call a live lock missing. `lstatSync` asks about the link itself.
    return lstatSync(lock, { throwIfNoEntry: false }) ? "unknown" : "free"
  }

  const pid = lockedPid(target, host)

  if (pid === null) return "unknown"

  if (pid === process.pid) return "free"

  return isAlive(pid) ? "running" : "stale"
}

/** Whether a pid is a process that still exists; signal 0 asks the system without touching it. */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)

    return true
  } catch {
    return false
  }
}

/** Clears a lock whose process is gone, so the next `requestSingleInstanceLock()` starts fresh. */
export function clearStaleLock(folder: string): void {
  for (const name of LOCK_FILES) rmSync(join(folder, name), { force: true })
}

/**
 * Says an instance is already running instead of exiting silently: the person has a window to look
 * at, a message to read and a next step, where a launch that just disappears has none.
 */
export async function announceRunning(options: {
  displayName: string
  showMessageBox: (options: MessageBoxOptions) => Promise<MessageBoxReturnValue>
}): Promise<void> {
  await options.showMessageBox({
    type: "info",
    buttons: ["OK"],
    message: `${options.displayName} is already running.`,
    detail: "Use the window that is already open, or quit it from its menu, then open this again.",
  })
}
