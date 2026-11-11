// Kriyabot's service worker: shows Web Push notices and opens the bot when one is clicked.
// The payload is a PushNotice from @kriyabot/notify/push-messages: { title, body, url, tag, subject }.
// An approval card's notice carries Allow once and Deny buttons that answer it without opening the
// app (POST /api/cards/answer with the session cookie); if that fails, the bot's chat opens.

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
