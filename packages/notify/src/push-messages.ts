/**
 * What a notice is about. `needs-you`: a bot waits on the user (kept a day by the push service).
 * `update`: work finished (dropped after two minutes, so a phone coming back online never shows
 * stale ones). `test`: the Settings check, sent even while the app is open.
 */
export type NoticeKind = "needs-you" | "update" | "test"

/** One notification as the service worker shows it. `tag` replaces an older one with the same tag. */
export interface PushNotice {
  kind: NoticeKind
  title: string
  body: string
  /** Opened when the notification is clicked. */
  url: string
  tag: string
}

/** How long the push service keeps an undelivered notice, by kind (seconds). */
export const NOTICE_TTL: Record<NoticeKind, number> = {
  "needs-you": 24 * 60 * 60,
  update: 2 * 60,
  test: 5 * 60,
}

/** A bot is waiting on an approval card. `reminder` is the nudge sent hours later. */
export function approvalNotice(
  bot: { id: number; name: string },
  action: string,
  cardId: string,
  reminder: boolean,
): PushNotice {
  return {
    kind: "needs-you",
    title: reminder ? `${bot.name} is still waiting for you` : `${bot.name} needs your OK`,
    body: `Wants to use ${action}. Open to allow or deny.`,
    url: `/bots/${bot.id}`,
    tag: `card-${cardId}`,
  }
}

/** Sent from Settings to check the whole path. */
export const TEST_NOTICE: PushNotice = {
  kind: "test",
  title: "Kriya notifications are on",
  body: "You will hear from your bots when they need you.",
  url: "/settings/notifications",
  tag: "test",
}

/**
 * A bot answered something on its own (a routine, a webhook, a check-in, another bot) while nobody
 * had that chat open: the start of its reply, linking to the chat.
 */
export function backgroundNotice(
  bot: { id: number; name: string },
  source: { label: string; threadId: number },
  reply: string,
): PushNotice {
  const text = reply.replaceAll(/\s+/g, " ").trim()

  return {
    kind: "update",
    title: `${bot.name} · ${source.label}`,
    body: text.length > 160 ? `${text.slice(0, 159)}…` : text || "Finished.",
    url: `/bots/${bot.id}?thread=${source.threadId}`,
    tag: `chat-${bot.id}-${source.threadId}`,
  }
}

/** A room round finished while nobody had the room open: who answered, and the first words. */
export function roomNotice(
  room: { id: number; name: string },
  replies: readonly { name: string; text: string }[],
): PushNotice {
  const names = [...new Set(replies.map((reply) => reply.name))]
  const first = replies[0]?.text.replaceAll(/\s+/g, " ").trim() ?? ""

  return {
    kind: "update",
    title: `${room.name} · ${names.join(", ")} replied`,
    body: first.length > 160 ? `${first.slice(0, 159)}…` : first || "New replies.",
    url: `/rooms/${room.id}`,
    tag: `room-${room.id}`,
  }
}
