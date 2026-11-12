import { NotificationMessage } from "@kriyabot/protocol/notifications"

import { desktopBridge } from "./desktop"

/**
 * Shows a hub `notification` frame as a native notification, unless the window is in front (the
 * page itself shows what changed; the Settings test always shows). Anything else is ignored.
 */
export function showNotification(data: unknown): void {
  const parsed = NotificationMessage.safeParse(data)

  if (!parsed.success) return

  const { kind, title, body, url, tag } = parsed.data
  const inFront = document.hasFocus() && kind !== "test"

  if (inFront) return

  void desktopBridge()?.notify({ title, body, path: url, tag })
}
