import { z } from "zod"

import { registerPwa } from "./pwa"

const ENDPOINT = "/api/web-push"
const OWNER = "vex.web-push-account"
const Settings = z.object({ publicKey: z.string().nullable() })

/** Whether the browser makes Web Push available to this app window. */
export function supportsWebNotifications(): boolean {
  const browser = globalThis.window

  return (
    !!browser &&
    "serviceWorker" in navigator &&
    "PushManager" in browser &&
    "Notification" in browser
  )
}

function rememberOwner(userId: string | null): void {
  try {
    if (userId) localStorage.setItem(OWNER, userId)
    else localStorage.removeItem(OWNER)
  } catch {
    // Push works for the active session even when browser storage is disabled.
  }
}

function subscriptionOwner(): string | null {
  try {
    return localStorage.getItem(OWNER)
  } catch {
    return null
  }
}

/** Reads the server key and checks if this account has enabled push in this browser. */
export async function webNotificationSettings(userId: string) {
  const response = await fetch(ENDPOINT, { cache: "no-store" })

  if (!response.ok) throw new Error("Could not check web notifications.")

  const { publicKey } = Settings.parse(await response.json())
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()

  return {
    publicKey,
    enabled:
      Notification.permission === "granted" && subscriptionOwner() === userId && !!subscription,
  }
}

function pushKey(publicKey: string): Uint8Array<ArrayBuffer> {
  const key = publicKey.replaceAll("-", "+").replaceAll("_", "/")

  return Uint8Array.from(atob(key), (character) => character.charCodeAt(0))
}

async function saveSubscription(subscription: PushSubscription): Promise<void> {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(subscription.toJSON()),
  })

  if (!response.ok) throw new Error("Vex could not save this browser’s notifications.")
}

/** Requests permission from a user gesture, then subscribes this browser. */
export async function enableWebNotifications(publicKey: string, userId: string): Promise<void> {
  const permission = await Notification.requestPermission()

  if (permission !== "granted") {
    throw new Error(
      permission === "denied"
        ? "Allow notifications for Vex in your browser settings."
        : "Notification permission was not granted.",
    )
  }

  const registration = await registerPwa()

  if (!registration) throw new Error("Could not start the app’s notification service.")

  const active = await navigator.serviceWorker.ready
  const previous = await active.pushManager.getSubscription()

  if (previous && subscriptionOwner() !== userId) await previous.unsubscribe()

  const options = { userVisibleOnly: true, applicationServerKey: pushKey(publicKey) }
  const subscription = await active.pushManager.subscribe(options)

  await saveSubscription(subscription)
  rememberOwner(userId)
}

/** Disables push on this browser and removes the subscription from Vex. */
export async function disableWebNotifications(): Promise<void> {
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()

  if (subscription) {
    const response = await fetch(ENDPOINT, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ endpoint: subscription.endpoint }),
    })

    if (!response.ok) throw new Error("Could not disable notifications. Try again.")

    await subscription.unsubscribe()
  }

  rememberOwner(null)
}

/** Refreshes opted-in push for a renewed session on the same account. */
export async function refreshWebNotifications(userId: string): Promise<void> {
  if (!supportsWebNotifications() || Notification.permission !== "granted") return

  const owner = subscriptionOwner()

  if (!owner) return

  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()

  if (subscriptionOwner() !== owner) return

  if (owner === userId) {
    if (subscription) await saveSubscription(subscription)

    return
  }

  // An account can change after expiry without going through Vex sign-out.
  if (subscription) await subscription.unsubscribe()

  if (subscriptionOwner() === owner) rememberOwner(null)
}

/** Clears this browser's subscription when its authenticated session ends. */
export async function clearWebNotifications(): Promise<void> {
  if (!supportsWebNotifications()) return

  rememberOwner(null)
  const registration = await navigator.serviceWorker.getRegistration()
  const subscription = await registration?.pushManager.getSubscription()

  if (subscription) await subscription.unsubscribe()
}
