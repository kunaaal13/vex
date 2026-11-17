import { NotificationMessage } from "@vex/core/protocol/notifications"

import { desktopBridge } from "./desktop"

/** A chat by bot and thread. */
export interface ChatRef {
  botId: number
  threadId: number
}

/** The chat the window shows now, if any (`showingChat` keeps it current). */
let chatOnScreen: ChatRef | null = null

/**
 * Marks `chat` as the one on screen until the returned function runs. A turn's notice for it is
 * skipped while the window is in front.
 */
export function showingChat(chat: ChatRef): () => void {
  const shown = { ...chat }

  chatOnScreen = shown

  return () => {
    if (chatOnScreen === shown) chatOnScreen = null
  }
}

/**
 * Whether a notice stays off screen. With the window in front: a turn's notice only when its chat
 * is the one showing (another chat's still shows), anything else always. The Settings test always
 * shows.
 */
export function noticeHidden(
  notice: Pick<NotificationMessage, "kind" | "chat">,
  inFront: boolean,
  onScreen: ChatRef | null,
): boolean {
  if (notice.kind === "test" || !inFront) return false

  if (!notice.chat) return true

  return notice.chat.botId === onScreen?.botId && notice.chat.threadId === onScreen.threadId
}

/** Shows a hub `notification` frame as a native notification unless `noticeHidden`. */
export function showNotification(data: unknown): void {
  const parsed = NotificationMessage.safeParse(data)

  if (!parsed.success) return

  const { title, body, url, tag } = parsed.data

  if (noticeHidden(parsed.data, document.hasFocus(), chatOnScreen)) return

  void desktopBridge()?.notify({ title, body, path: url, tag })
}
