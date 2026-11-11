/**
 * Installing Kriya as an app. Chromium browsers fire `beforeinstallprompt` once, often before any
 * menu mounts, so the event is caught here at import and kept for the "Install app" item. Safari
 * on iPhone and iPad has no prompt: there the item explains Share → Add to Home Screen.
 */

/** The service worker's URL, for registering and for finding its registration. */
export const SW_URL = "/sw.js"

/** Chromium's install prompt event (not in the DOM typings). */
interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>
}

/** How the app can be installed right now. */
export type InstallState =
  | { kind: "installed" }
  | { kind: "prompt" }
  | { kind: "ios" }
  | { kind: "unavailable" }

let deferred: InstallPromptEvent | null = null
let installed = false
const listeners = new Set<() => void>()

const notify = () => {
  for (const listener of listeners) listener()
}

const isPromptEvent = (event: Event): event is InstallPromptEvent => "prompt" in event

if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (event) => {
    if (!isPromptEvent(event)) return

    // Kept for the menu item instead of the browser's own mini-bar.
    event.preventDefault()
    deferred = event
    notify()
  })
  window.addEventListener("appinstalled", () => {
    deferred = null
    installed = true
    notify()
  })
}

/** Whether this page runs as the installed app. */
function standalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    ("standalone" in navigator && navigator.standalone === true)
  )
}

/** Safari on iPhone or iPad (iPadOS reports a Mac with touch). */
function appleMobile(): boolean {
  const { userAgent, maxTouchPoints } = navigator

  return /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
}

/** The current install state; stable between changes, for `useSyncExternalStore`. */
let snapshot: InstallState = { kind: "unavailable" }

function computeState(): InstallState {
  if (installed || standalone()) return { kind: "installed" }

  if (deferred) return { kind: "prompt" }

  return appleMobile() ? { kind: "ios" } : { kind: "unavailable" }
}

export function installState(): InstallState {
  const next = computeState()

  if (next.kind !== snapshot.kind) snapshot = next

  return snapshot
}

/** The state on the server: nothing to install. */
export const SERVER_INSTALL_STATE: InstallState = { kind: "unavailable" }

export function subscribeInstall(listener: () => void): () => void {
  listeners.add(listener)

  return () => listeners.delete(listener)
}

/** Shows the browser's install prompt; true when the user installed. */
export async function promptInstall(): Promise<boolean> {
  const event = deferred

  if (!event) return false

  deferred = null
  await event.prompt()

  const { outcome } = await event.userChoice

  notify()

  return outcome === "accepted"
}

/** Registers the service worker (pushes, and what browsers need to offer the install). */
export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator)) return

  void navigator.serviceWorker.register(SW_URL).catch(() => undefined)
}
