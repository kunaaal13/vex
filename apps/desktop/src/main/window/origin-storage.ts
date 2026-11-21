import { existsSync, writeFileSync } from "node:fs"
import { join } from "node:path"

import { app, BrowserWindow, type Session } from "electron"
import { z } from "zod"

import { LEGACY_PAGE_ORIGIN, PAGE_ORIGIN } from "./urls"

/**
 * Set at the new origin once the carry-over has run. Its presence is what makes the migration
 * one-shot: without it every launch would copy the old origin's keys again, and a draft the user
 * deleted would come back the next time the app started.
 */
export const MIGRATED_MARKER = "vex-origin-migrated"

/**
 * The same completion marker beside the profile, so a launched install reads one `existsSync`
 * instead of booting a hidden document at the new origin to look for `MIGRATED_MARKER`.
 */
const MIGRATED_FILE = "origin-migrated"

/** An origin's storage as `JSON.stringify(localStorage)` returns it: string keys to string values. */
const OriginEntries = z.record(z.string(), z.string())

/**
 * Moves the page's stored settings from the origin this app used before the rename
 * (`app://kriyabot`) to the one it uses now (`app://vex`).
 *
 * localStorage is keyed by origin, so a new origin starts empty. Without this, a user's theme,
 * their collapsed panels and the text they had not sent would all be gone after the update.
 *
 * Runs once. After the marker is set the old origin is never read again, so a key the user
 * deletes stays deleted. Only keys the new origin does not already hold are written.
 *
 * Never throws. A machine that never ran the old origin, a blocked store or a failed window all
 * end the same way: the app starts with whatever it has.
 */
export async function adoptPreviousOriginStorage(target: Session): Promise<void> {
  const file = join(app.getPath("userData"), MIGRATED_FILE)

  if (existsSync(file)) return

  const marker = await inHiddenWindow(
    target,
    PAGE_ORIGIN,
    `localStorage.getItem(${JSON.stringify(MIGRATED_MARKER)}) !== null`,
  )

  // A failed or timed-out read yields null. Only a genuine absent marker (false) means a fresh
  // profile; adopting on a failed read could restore keys the user deleted. Retry next launch.
  if (marker === null) return

  // Carried over before this file existed: record it, so later launches skip the hidden window.
  if (marker === true) {
    markMigrated(file)

    return
  }

  const previous = await readOrigin(target, LEGACY_PAGE_ORIGIN)

  // A failed read is not an empty store: leaving the marker unset lets the next launch retry.
  if (previous === null) return

  const pairs = Object.entries(previous)
    .filter(([key]) => isCarried(key))
    .toSorted(
      ([left], [right]) =>
        Number(left.startsWith("kriyabot")) - Number(right.startsWith("kriyabot")),
    )

  // Mark only after all writes succeed, so a blocked or full store can retry on the next launch.
  const written = await writeOrigin(target, pairs)

  if (written) markMigrated(file)
}

/** Every key an origin holds, read from a hidden document there; null when it cannot be read. */
async function readOrigin(
  target: Session,
  origin: string,
  expression = "JSON.stringify(localStorage)",
): Promise<Record<string, string> | null> {
  const value = await inHiddenWindow(target, origin, expression)

  if (typeof value !== "string") return null

  try {
    const parsed = OriginEntries.safeParse(JSON.parse(value))

    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Writes `pairs` and the completion marker from a document at the new origin; false when it could not. */
async function writeOrigin(target: Session, pairs: [string, string][]): Promise<boolean> {
  const written = await inHiddenWindow(
    target,
    PAGE_ORIGIN,
    `(() => {
      const pairs = ${JSON.stringify(pairs)}
      for (const [key, value] of pairs) {
        const name = key.startsWith("kriyabot-") ? "vex-" + key.slice("kriyabot-".length)
          : key.startsWith("kriyabot:") ? "vex:" + key.slice("kriyabot:".length) : key
        if (localStorage.getItem(name) === null) localStorage.setItem(name, value)
      }
      localStorage.setItem(${JSON.stringify(MIGRATED_MARKER)}, "1")
      return "done"
    })()`,
  )

  // A failed window or script yields null; the script returns its sentinel once every write ran.
  return written === "done"
}

/** Records the carry-over beside the profile; a failed write only costs one more probe. */
function markMigrated(file: string): void {
  try {
    writeFileSync(file, "1")
  } catch {
    // The origin's own marker still stops the carry-over from repeating.
  }
}

/** Runs `expression` in a hidden window at `origin`; null when the window or script fails or times out. */
async function inHiddenWindow(
  target: Session,
  origin: string,
  expression: string,
): Promise<unknown> {
  let window: BrowserWindow | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), WINDOW_TIMEOUT_MS)
  })

  try {
    const created = new BrowserWindow({
      show: false,
      webPreferences: { session: target, contextIsolation: true, sandbox: true },
    })

    window = created

    const work = (async () => {
      await created.loadURL(`${origin}${ORIGIN_MIGRATION_PATH}`)

      return created.webContents.executeJavaScript(expression)
    })()

    return await Promise.race([work, timeout])
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    window?.destroy()
  }
}

/**
 * Whether a key from the old origin belongs to the app rather than to whatever else once ran
 * there. Only the app's own names are carried: a `kriyabot-` key (which becomes `vex-`), or one
 * already under the new name.
 */
function isCarried(key: string): boolean {
  return ["kriyabot-", "kriyabot:", "vex-", "vex:"].some((prefix) => key.startsWith(prefix))
}

/** How long the hidden window has to load and run its script before we give up and move on. */
const WINDOW_TIMEOUT_MS = 2_000

/** The path the hidden window loads. It renders nothing; the handler answers it like any page. */
export const ORIGIN_MIGRATION_PATH = "/origin-migration"
