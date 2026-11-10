import { z } from "zod"

/**
 * What a notice is about. `needs-you`: a bot waits on the user (kept a day by the push service).
 * `update`: work finished (dropped after two minutes, so a phone coming back online never shows
 * stale ones). `test`: the Settings check, sent even while the app is open.
 */
export type NoticeKind = "needs-you" | "update" | "test"

/** One logical event. `eventId` dedupes retries; `tag` only replaces a displayed notice. */
export const PushNotice = z.object({
  eventId: z.string().min(1).max(500),
  kind: z.enum(["needs-you", "update", "test"]),
  title: z.string().max(300),
  body: z.string().max(2000),
  url: z.string().startsWith("/"),
  tag: z.string().max(300),
  subject: z
    .discriminatedUnion("kind", [
      z.object({ kind: z.literal("card"), botId: z.int().positive(), cardId: z.string() }),
      z.object({
        kind: z.literal("commitment"),
        id: z.string().uuid(),
        revision: z.int().positive(),
      }),
    ])
    .optional(),
})

export type PushNotice = z.infer<typeof PushNotice>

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
    eventId: `card:${bot.id}:${cardId}:${reminder ? "reminder-4h" : "initial"}`,
    subject: { kind: "card", botId: bot.id, cardId },
    kind: "needs-you",
    title: reminder ? `${bot.name} is still waiting for you` : `${bot.name} needs your OK`,
    body: `Wants to use ${action}. Open to allow or deny.`,
    url: `/bots/${bot.id}`,
    tag: `card-${bot.id}-${cardId}`,
  }
}

/** Sent from Settings to check the whole path. */
export const TEST_NOTICE: PushNotice = {
  eventId: "test",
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
  source: { label: string; threadId: number; turnId: number },
  reply: string,
): PushNotice {
  const text = reply.replaceAll(/\s+/g, " ").trim()

  return {
    kind: "update",
    eventId: `turn:${bot.id}:${source.threadId}:${source.turnId}`,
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
  roundId: string,
): PushNotice {
  const names = [...new Set(replies.map((reply) => reply.name))]

  const first = replies[0]?.text.replaceAll(/\s+/g, " ").trim() ?? ""

  return {
    kind: "update",
    eventId: `room:${room.id}:${roundId}`,
    title: `${room.name} · ${names.join(", ")} replied`,
    body: first.length > 160 ? `${first.slice(0, 159)}…` : first || "New replies.",
    url: `/rooms/${room.id}`,
    tag: `room-${room.id}`,
  }
}
