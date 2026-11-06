// Kriyabot's service worker: shows Web Push notices and opens the bot when one is clicked.
// The payload is a PushNotice from @kriyabot/notify/push-messages: { title, body, url, tag }.

self.addEventListener("push", (event) => {
  const notice = event.data
    ? event.data.json()
    : { title: "Kriyabot", body: "", url: "/", tag: "kriyabot" }

  event.waitUntil(
    self.registration.showNotification(notice.title, {
      body: notice.body,
      tag: notice.tag,
      renotify: true,
      data: { url: notice.url },
    }),
  )
})

self.addEventListener("notificationclick", (event) => {
  event.notification.close()

  const url = new URL(event.notification.data?.url ?? "/", self.location.origin).href

  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url.startsWith(self.location.origin))

      if (open) return open.navigate(url).then((client) => client?.focus())

      return self.clients.openWindow(url)
    }),
  )
})
