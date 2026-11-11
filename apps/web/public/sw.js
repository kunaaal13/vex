// Kriyabot's service worker: shows Web Push notices and opens the bot when one is clicked.
// The payload is a PushNotice from @kriyabot/notify/push-messages: { title, body, url, tag, subject }.
// An approval card's notice carries Allow once and Deny buttons that answer it without opening the
// app (POST /api/cards/answer with the session cookie); if that fails, the bot's chat opens.
//
// It also makes the installed app start fast and fail kindly: built assets (content-hashed under
// /assets/), fonts and icons come from a cache after their first load, and a page load with no
// connection gets /offline.html, which retries when the connection is back. Pages themselves always
// come from the network, since they carry the signed-in user's data.

/** Bump to drop every cached file on the next activation. */
const CACHE = "kriya-v1"

/** Fetched on install, so the offline page works before the first time it is needed. */
const PRECACHE = ["/offline.html", "/favicon.svg", "/icon-192.png", "/icon-light-192.png"]

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

/**
 * Built files (content-hashed), fonts and the app's own icons in the site root: none change under
 * the same URL, so the cache answers first. An icon redrawn under its old name needs a `CACHE` bump.
 */
function isImmutable(url) {
  if (url.origin !== self.location.origin) return false

  return (
    url.pathname.startsWith("/assets/") ||
    /\.woff2?$/.test(url.pathname) ||
    /^\/[\w-]+\.(png|svg)$/.test(url.pathname)
  )
}

/** Cache first, then the network (keeping a copy of what it sent). */
function cacheFirst(request) {
  return caches.match(request).then(
    (cached) =>
      cached ??
      fetch(request).then((response) => {
        if (response.ok) {
          const copy = response.clone()

          void caches
            .open(CACHE)
            .then((cache) => cache.put(request, copy))
            .catch(() => undefined)
        }

        return response
      }),
  )
}

self.addEventListener("fetch", (event) => {
  const { request } = event

  if (request.method !== "GET") return

  if (request.mode === "navigate") {
    event.respondWith(fetch(request).catch(() => caches.match("/offline.html")))

    return
  }

  if (isImmutable(new URL(request.url))) event.respondWith(cacheFirst(request))
})

self.addEventListener("push", (event) => {
  const notice = event.data
    ? event.data.json()
    : { title: "Kriya", body: "", url: "/", tag: "kriyabot" }

  const card = notice.subject?.kind === "card" && notice.subject.answerable ? notice.subject : null

  // Something needs the user: a dot on the app icon until the app opens and sets the real count.
  if (notice.kind === "needs-you" && self.navigator.setAppBadge) {
    self.navigator.setAppBadge().catch(() => undefined)
  }

  event.waitUntil(
    self.registration.showNotification(notice.title, {
      body: notice.body,
      tag: notice.tag,
      renotify: true,
      data: { url: notice.url, card },
      actions: card
        ? [
            { action: "allow", title: "Allow once" },
            { action: "deny", title: "Deny" },
          ]
        : [],
    }),
  )
})

/** Opens (or focuses) the app at `url`. */
function openApp(path) {
  const url = new URL(path ?? "/", self.location.origin).href

  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
    const open = windows.find((client) => client.url.startsWith(self.location.origin))

    if (open) return open.navigate(url).then((client) => client?.focus())

    return self.clients.openWindow(url)
  })
}

/** Answers a card from its notification; opens the chat when the answer does not go through. */
function answerCard(card, decision, path) {
  return fetch("/api/cards/answer", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ botId: card.botId, cardId: card.cardId, decision }),
  })
    .then((response) => {
      if (!response.ok) return openApp(path)

      return undefined
    })
    .catch(() => openApp(path))
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close()

  const { url, card } = event.notification.data ?? {}

  if (card && (event.action === "allow" || event.action === "deny")) {
    event.waitUntil(answerCard(card, event.action, url))

    return
  }

  event.waitUntil(openApp(url))
})
