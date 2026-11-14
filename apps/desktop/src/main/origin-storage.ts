import { BrowserWindow, type Session } from "electron"

import { LEGACY_PAGE_ORIGIN, PAGE_ORIGIN } from "./urls"

/**
 * Moves the page's stored settings from the origin this app used before the rename
 * (`app://kriyabot`) to the one it uses now (`app://vex`).
 *
 * localStorage is keyed by origin, so a new origin starts empty. Without this, a user's theme,
 * their collapsed panels and the text they had not sent would all be gone after the update.
 * Both origins are served by the same session, so the old one's storage is still readable — but
 * only from a document at that origin, which is why this opens one, hidden, and closes it again.
 *
 * Only keys the new origin does not already hold are written, so a value already saved there
 * wins. The old copy is left alone: a downgrade still finds it.
 *
 * Never throws. A machine that never ran the old origin, a blocked store or a failed window all
 * end the same way: the app starts with whatever it has.
 */
export async function adoptPreviousOriginStorage(target: Session): Promise<void> {
  const previous = await readPreviousOrigin(target)

  if (previous === null) return

  const pairs = Object.entries(previous).filter(([key]) => isCarried(key))

  if (pairs.length === 0) return

  let window: BrowserWindow | null = null

  try {
    // Written from a document at the new origin, since that is the store being filled.
    window = new BrowserWindow({
      show: false,
      webPreferences: { session: target, contextIsolation: true, sandbox: true },
    })

    await window.loadURL(`${PAGE_ORIGIN}${ORIGIN_MIGRATION_PATH}`)

    await window.webContents.executeJavaScript(
      `(() => {
        const pairs = ${JSON.stringify(pairs)}
        for (const [key, value] of pairs) {
          const name = key.startsWith("kriyabot-") ? "vex-" + key.slice("kriyabot-".length) : key
          if (localStorage.getItem(name) === null) localStorage.setItem(name, value)
        }
      })()`,
    )
  } catch {
    // Blocked or full: the app starts with defaults rather than failing to start.
  } finally {
    window?.destroy()
  }
}

/** Every key the old origin holds, read from a hidden document there; null when it has none. */
async function readPreviousOrigin(target: Session): Promise<Record<string, string> | null> {
  let window: BrowserWindow | null = null

  try {
    window = new BrowserWindow({
      show: false,
      webPreferences: { session: target, contextIsolation: true, sandbox: true },
    })

    await window.loadURL(`${LEGACY_PAGE_ORIGIN}/origin-migration`)

    const stored = await window.webContents.executeJavaScript("JSON.stringify(localStorage)")

    return typeof stored === "string" ? (JSON.parse(stored) as Record<string, string>) : null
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
