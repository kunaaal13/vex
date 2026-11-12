import type { DesktopNotice } from "@kriyabot/protocol/desktop"
import { Notification } from "electron"

/** Notifications on screen by tag, so a newer one replaces the older (a card's reminder). */
const shown = new Map<string, Notification>()

/**
 * Shows a native notification. A click runs `open` with the notice's path (the window comes up on
 * it); a notice with the same tag as one on screen replaces it.
 */
export function showNotice(notice: DesktopNotice, open: (path: string) => void): void {
  if (!Notification.isSupported()) return

  shown.get(notice.tag)?.close()

  const notification = new Notification({ title: notice.title, body: notice.body, silent: false })

  notification.on("click", () => open(notice.path))
  notification.on("close", () => {
    if (shown.get(notice.tag) === notification) shown.delete(notice.tag)
  })

  shown.set(notice.tag, notification)
  notification.show()
}
