const origin = self.location.origin
const inbox = new URL("/inbox?filter=needs", origin).href

function notificationUrl(path) {
  if (typeof path !== "string" || !path) return inbox

  try {
    const url = new URL(path, origin)

    if (
      url.protocol === self.location.protocol &&
      url.origin === origin &&
      !url.username &&
      !url.password
    )
      return url.href
  } catch {
    // Invalid links can still open the inbox.
  }

  return inbox
}

function vexWindows() {
  return self.clients.matchAll({ type: "window", includeUncontrolled: true })
}

self.addEventListener("install", (event) => event.waitUntil(self.skipWaiting()))
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()))

self.addEventListener("push", (event) => {
  event.waitUntil(showNotification(event))
})

async function showNotification(event) {
  let payload = null

  try {
    payload = event.data?.json()
  } catch {
    // A wake-up with no usable payload can still show the generic notification.
  }

  const windows = await vexWindows()
  const test = payload?.kind === "test"
  const silent = windows.some((window) => window.focused && window.visibilityState === "visible")

  // A lock screen can show these strings. Keep the contents of the request in Vex.
  await self.registration.showNotification(test ? "Vex test notification" : "Vex needs you", {
    body: test ? "Notifications are on for this device." : "Open Vex to view the request.",
    icon: "/pwa/icon-192.png",
    tag: typeof payload?.tag === "string" ? payload.tag : undefined,
    silent,
    data: { url: notificationUrl(payload?.url) },
  })
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close()
  const url = notificationUrl(event.notification.data?.url)

  event.waitUntil(openVex(url))
})

async function openVex(url) {
  const windows = await vexWindows()
  const window = windows.find((client) => client.url === url) ?? windows[0]

  if (window) {
    try {
      const target = window.url === url ? window : await window.navigate(url)

      if (target) return await target.focus()
    } catch {
      // The window can close between the lookup and navigation.
    }
  }

  return self.clients.openWindow(url)
}
