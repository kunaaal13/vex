import { BrowserWindow, type Session } from "electron"

import { LEGACY_PAGE_ORIGIN, PAGE_ORIGIN } from "./urls"

/**
 * Set at the new origin once the carry-over has run. Its presence is what makes the migration
 * one-shot: without it every launch would copy the old origin's keys again, and a draft the user
 * deleted would come back the next time the app started.
 */
export const MIGRATED_MARKER = "vex-origin-migrated"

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
  if (await hasMigrated(target)) return

  const previous = await readOrigin(target, LEGACY_PAGE_ORIGIN)

  if (previous === null) return

  const pairs = Object.entries(previous).filter(([key]) => isCarried(key))

  if (pairs.length > 0) await writeOrigin(target, pairs)

  // Set even when there was nothing to carry: the old origin has been looked at, and looking
  // again would only risk bringing back something deleted.
  await markMigrated(target)
}

/** Whether this profile has already been carried over. */
async function hasMigrated(target: Session): Promise<boolean> {
  const value = await inHiddenWindow(
    target,
    PAGE_ORIGIN,
    `localStorage.getItem(${JSON.stringify(MIGRATED_MARKER)})`,
  )

  return typeof value === "string" && value !== "null"
}

/** Sets the marker at the new origin. */
async function markMigrated(target: Session): Promise<void> {
  await writeOrigin(target, [], `localStorage.setItem(${JSON.stringify(MIGRATED_MARKER)}, "1")`)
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
    const parsed = JSON.parse(value)

    return typeof parsed === "string" ? null : (parsed as Record<string, string>)
  } catch {
    return null
  }
}

/** Writes `pairs` (and `extra` script, if given) from a document at the new origin. */
async function writeOrigin(target: Session, pairs: [string, string][], extra = ""): Promise<void> {
  await inHiddenWindow(
    target,
    PAGE_ORIGIN,
    `(() => {
      const pairs = ${JSON.stringify(pairs)}
      for (const [key, value] of pairs) {
        const name = key.startsWith("kriyabot-") ? "vex-" + key.slice("kriyabot-".length) : key
        if (localStorage.getItem(name) === null) localStorage.setItem(name, value)
      }
      ${extra}
    })()`,
  )
}

/** Runs `expression` in a hidden window at `origin`; null when the window or the script fails. */
async function inHiddenWindow(
  target: Session,
  origin: string,
  expression: string,
): Promise<unknown> {
  let window: BrowserWindow | null = null

  try {
    window = new BrowserWindow({
      show: false,
      webPreferences: { session: target, contextIsolation: true, sandbox: true },
    })

    await window.loadURL(`${origin}${ORIGIN_MIGRATION_PATH}`)

    return await window.webContents.executeJavaScript(expression)
  } catch {
    return null
  } finally {
    window?.destroy()
  }
}

/**
 * Whether a key from the old origin belongs to the app rather than to whatever else once ran
 * there. Only the app's own names are carried: a `kriyabot-` key (which becomes `vex-`), or one
 * already under the new name.
 */
function isCarried(key: string): boolean {
  return key.startsWith("kriyabot-") || key.startsWith("vex-")
}

/** The path the hidden window loads. It renders nothing; the handler answers it like any page. */
export const ORIGIN_MIGRATION_PATH = "/origin-migration"

/** The two origins this migration spans, for tests. */
export const ORIGINS = { from: LEGACY_PAGE_ORIGIN, to: PAGE_ORIGIN } as const
