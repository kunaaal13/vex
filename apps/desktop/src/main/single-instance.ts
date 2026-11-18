/**
 * One Vex per data folder, and a way through the crash that used to lock the app out of its own
 * data folder. Chromium carries its single instance in `SingletonLock`, a symlink to
 * `<hostname>-<pid>`, beside the socket that lock guards. A crash or a force quit leaves them
 * naming a process that is gone, and `requestSingleInstanceLock()` then answers false forever, so
 * the app quit with no window and nothing written, which reads as the app being broken.
 *
 * Chromium's files cannot be cleared safely by whoever sees them: two launches that both see a dead
 * pid could each remove the lock the other had just taken, and then run side by side on one data
 * folder. So a claim file of Vex's own decides who may touch them. Creating it is atomic, exactly
 * one launch wins it, and only the winner clears Chromium's leftovers and asks for the lock.
 */
import {
  closeSync,
  openSync,
  readFileSync,
  readlinkSync,
  rmSync,
  unlinkSync,
  writeSync,
} from "node:fs"
import { join } from "node:path"

import { isInteger } from "@vex/core/shared/guards"
import type { MessageBoxOptions, MessageBoxReturnValue } from "electron"

/** Who holds the data folder, as far as this launch can tell. */
export type Claim =
  | { kind: "primary" }
  | { kind: "held"; pid: number }
  | { kind: "unknown"; reason: string }

/** Whether a pid is still a process, with the system's own answer rather than a guess. */
export type Liveness = "alive" | "dead" | "unknown"

const CLAIM = "vex-instance"
const CHROMIUM_LOCK = "SingletonLock"

/** What Chromium leaves behind: the lock, the socket it guards, and the token that socket accepts. */
const CHROMIUM_FILES = [CHROMIUM_LOCK, "SingletonCookie", "SingletonSocket"] as const

/** A pid past this cannot be a Linux or macOS process id. */
const MAX_PID = 2 ** 31 - 1

/**
 * The pid a `<hostname>-<pid>` target names, or null when it names something this launch cannot
 * judge. The split is at the last dash because hostnames carry dashes, and the whole hostname has
 * to match: another computer's lock in a shared home directory says nothing about this one.
 */
export function lockedPid(target: string, host: string): number | null {
  const dash = target.lastIndexOf("-")

  if (dash <= 0 || target.slice(0, dash) !== host) return null

  const pid = Number(target.slice(dash + 1))

  return isInteger(pid) && pid > 0 && pid <= MAX_PID ? pid : null
}

/**
 * Whether a pid is alive. Only "no such process" counts as dead: a permission error says the pid
 * exists and is not ours to signal, and anything else says the system did not answer.
 */
export function liveness(pid: number): Liveness {
  try {
    process.kill(pid, 0)

    return "alive"
  } catch (cause) {
    if (isErrno(cause, "ESRCH")) return "dead"

    return "unknown"
  }
}

function isErrno(cause: unknown, code: string): boolean {
  return cause instanceof Error && "code" in cause && cause.code === code
}

/** Writes this process into the claim file, and answers whether it got there first. */
function writeClaim(path: string, host: string): boolean {
  try {
    const fd = openSync(path, "wx", 0o600)

    writeSync(fd, `${host}-${process.pid}\n`)
    closeSync(fd)

    return true
  } catch (cause) {
    if (isErrno(cause, "EEXIST")) return false

    throw cause
  }
}

type Judgement = { kind: "gone" } | { kind: "kept"; claim: Claim }

/** What the claim file says: a launch that is gone, or one whose answer the caller must report. */
function judgeClaim(path: string, host: string, isAlive: (pid: number) => Liveness): Judgement {
  let target: string

  try {
    target = readFileSync(path, "utf8").trim()
  } catch (cause) {
    if (isErrno(cause, "ENOENT")) return { kind: "gone" }

    return { kind: "kept", claim: { kind: "unknown", reason: "the claim could not be read" } }
  }

  const pid = lockedPid(target, host)

  if (pid === null) {
    return { kind: "kept", claim: { kind: "unknown", reason: "the claim names another computer" } }
  }

  if (pid === process.pid) return { kind: "gone" }

  const state = isAlive(pid)

  if (state === "dead") return { kind: "gone" }

  if (state === "alive") return { kind: "kept", claim: { kind: "held", pid } }

  return {
    kind: "kept",
    claim: { kind: "unknown", reason: "the claiming process could not be checked" },
  }
}

/**
 * Takes the data folder, clearing a claim left by a launch that is gone. Only the launch that wins
 * the claim reports `primary`; one that is still running is reported so the caller can hand the
 * launch over to it.
 */
export function claimInstance(
  folder: string,
  host: string,
  isAlive: (pid: number) => Liveness = liveness,
): Claim {
  const path = join(folder, CLAIM)

  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (writeClaim(path, host)) return { kind: "primary" }

    const judged = judgeClaim(path, host, isAlive)

    if (judged.kind === "kept") return judged.claim

    try {
      unlinkSync(path)
    } catch {
      // Another launch cleared it at the same moment; the next attempt decides who owns the folder.
    }
  }

  return { kind: "unknown", reason: "another launch kept replacing the claim" }
}

/**
 * Records this process as the one holding the folder, once Chromium has agreed that it is. Used by
 * the launch that inherited a claim it could not judge (a foreign one, or a damaged one).
 */
export function holdClaim(folder: string, host: string): void {
  try {
    unlinkSync(join(folder, CLAIM))
  } catch {
    // No claim to replace.
  }

  try {
    writeClaim(join(folder, CLAIM), host)
  } catch {
    // Without a claim the next launch falls back to Chromium's own answer, which is where this started.
  }
}

/**
 * Releases the claim on the way out. A launch that dies without reaching this leaves the file
 * behind, and the next launch recovers it from the pid it names.
 */
export function releaseClaim(folder: string): void {
  try {
    rmSync(join(folder, CLAIM), { force: true })
  } catch {
    // Nothing to release, or a folder that cannot be written: the pid check covers both.
  }
}

/**
 * Whether Chromium's lock names a process that is gone. Only the launch holding the claim may act on
 * this: a lock naming a live process, this one, another computer, or a file that is not the symlink
 * Chromium writes is left alone.
 */
export function chromiumLockIsStale(
  folder: string,
  host: string,
  isAlive: (pid: number) => Liveness = liveness,
): boolean {
  let target: string

  try {
    target = readlinkSync(join(folder, CHROMIUM_LOCK))
  } catch {
    return false
  }

  const pid = lockedPid(target, host)

  if (pid === null || pid === process.pid) return false

  return isAlive(pid) === "dead"
}

/** Clears a Chromium lock whose process is gone, so `requestSingleInstanceLock()` starts fresh. */
export function clearStaleChromiumLock(folder: string): void {
  for (const name of CHROMIUM_FILES) rmSync(join(folder, name), { force: true })
}

/**
 * Says an instance is already running instead of exiting silently: the person has a message to read
 * and a next step, where a launch that just disappears has none.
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
