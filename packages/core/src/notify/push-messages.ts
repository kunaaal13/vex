import type { Commitment } from "@vex/core/commitments/schema"
import { z } from "zod"

import { Seq, ThreadId } from "../chat/ids"
import { clip as clipText, oneLine, plainText } from "../utils/text"

/**
 * What a notice is about. `needs-you`: a bot waits on the user (kept a day by the push service).
 * `update`: work finished (dropped after two minutes, so a phone coming back online never shows
 * stale ones). `outcome`: a tracked outcome was reached (kept a day, normal urgency: it stays true
 * while the phone is offline). `test`: the Settings check, sent even while the app is open.
 */
export type NoticeKind = "needs-you" | "update" | "outcome" | "test"

/** Identifies the exact chat message that asked for permission. */
export const PermissionNoticeSubject = z.object({
  kind: z.literal("permission"),
  botId: z.int().positive(),
  threadId: ThreadId,
  requestId: z.string().uuid(),
  displayedSeq: Seq,
})

/** One logical event. `eventId` dedupes retries; `tag` only replaces a displayed notice. */
export const PushNotice = z.object({
  eventId: z.string().min(1).max(500),
  kind: z.enum(["needs-you", "update", "outcome", "test"]),
  title: z.string().max(300),
  body: z.string().max(2000),
  url: z.string().startsWith("/"),
  tag: z.string().max(300),
  subject: z
    .discriminatedUnion("kind", [
      z.object({
        kind: z.literal("card"),
        botId: z.int().positive(),
        cardId: z.string(),
        /** The push offers Allow once and Deny buttons (not for handoffs, which need the page). */
        answerable: z.boolean().optional(),
      }),
      PermissionNoticeSubject,
      z.object({ kind: z.literal("desk"), cardId: z.string().min(1) }),
      z.object({
        kind: z.literal("commitment"),
        id: z.string().uuid(),
        revision: z.int().positive(),
      }),
      /** A turn finished in this chat: the app skips the notice while the chat is in front. */
      z.object({ kind: z.literal("chat"), botId: z.int().positive(), threadId: ThreadId }),
    ])
    .optional(),
})

export type PushNotice = z.infer<typeof PushNotice>

/** The bot a notice comes from, or null when there is no bot subject. */
export function noticeBotId(notice: PushNotice): number | null {
  const subject = notice.subject

  return subject && "botId" in subject ? subject.botId : null
}

/** How long the push service keeps an undelivered notice, by kind (seconds). */
export const NOTICE_TTL: Record<NoticeKind, number> = {
  "needs-you": 24 * 60 * 60,
  update: 2 * 60,
  outcome: 24 * 60 * 60,
  test: 5 * 60,
}

/** One line of at most `max` characters, cut with an ellipsis. */
function clip(text: string, max: number): string {
  return clipText(oneLine(text), max)
}

/** Characters of a reply a turn notice shows. */
export const REPLY_NOTICE_CHARS = 160

/** A reply as a notice body: its Markdown read as plain text, on one line, clipped. */
export function replyBody(reply: string): string {
  return clip(plainText(reply), REPLY_NOTICE_CHARS)
}

/** A bot is waiting on an approval card. `reminder` is the nudge sent hours later. */
export function approvalNotice(
  bot: { id: number; name: string },
  action: string,
  cardId: string,
  reminder: boolean,
  answerable = true,
  threadId?: number,
): PushNotice {
  return {
    eventId: `card:${bot.id}:${cardId}:${reminder ? "reminder-4h" : "initial"}`,
    subject: { kind: "card", botId: bot.id, cardId, answerable },
    kind: "needs-you",
    title: reminder ? `${bot.name} is still waiting for you` : `${bot.name} needs your OK`,
    body: answerable
      ? `Wants to use ${action}. Allow or deny here, or open it to read the details.`
      : `Wants to use ${action}. Open to allow or deny.`,
    url: threadId === undefined ? `/bots/${bot.id}` : `/bots/${bot.id}?thread=${threadId}`,
    tag: `card-${bot.id}-${cardId}`,
  }
}

/** A bot asked the user a question (`ask_user`) and waits for the answer on its card. */
export function questionNotice(
  bot: { id: number; name: string },
  card: { id: string; threadId: number },
  reminder: boolean,
): PushNotice {
  return {
    eventId: `card:${bot.id}:${card.id}:${reminder ? "reminder-4h" : "initial"}`,
    subject: { kind: "card", botId: bot.id, cardId: card.id, answerable: false },
    kind: "needs-you",
    title: reminder ? `${bot.name} is still waiting for your answer` : `${bot.name} has a question`,
    body: "Open Vex to answer.",
    url: `/bots/${bot.id}?thread=${card.threadId}`,
    tag: `card-${bot.id}-${card.id}`,
  }
}

/** Consent is given in chat by replying to a specific message. */
export function permissionNotice(
  botName: string,
  request: Omit<z.infer<typeof PermissionNoticeSubject>, "kind">,
): PushNotice {
  const { botId, threadId, requestId, displayedSeq } = request

  return {
    eventId: `permission:${botId}:${requestId}:${displayedSeq}`,
    subject: { kind: "permission", ...request },
    kind: "needs-you",
    title: clip(`${botName} needs your permission`, 300),
    body: "Open Vex to review the request.",
    url: `/bots/${botId}?thread=${threadId}&at=${displayedSeq}`,
    tag: `permission-${botId}-${requestId}`,
  }
}

/** Sent from Settings to check the whole path; the caller supplies a fresh id for each check. */
export function testNotice(id: string): PushNotice {
  return {
    eventId: `test:${id}`,
    kind: "test",
    title: "Vex notifications are on",
    body: "You will hear from your bots when they need you.",
    url: "/settings/notifications",
    tag: "test",
  }
}

/**
 * A bot put a card with actions on the Desk: it offers to do something and waits for a tap.
 * Cards without actions push nothing; the bot's reply notice already covers them.
 */
export function deskNotice(
  bot: { name: string },
  card: { id: string; title: string; why: string },
): PushNotice {
  return {
    eventId: `desk:${card.id}`,
    subject: { kind: "desk", cardId: card.id },
    kind: "needs-you",
    title: clip(`${bot.name} · ${card.title}`, 300),
    body: clip(card.why, 160),
    url: "/inbox?filter=needs",
    tag: `desk-${card.id}`,
  }
}

/** Reads the exact Desk card id, including notices queued before they had a subject. */
export function deskNoticeCardId(notice: PushNotice): string | null {
  if (notice.subject) return notice.subject.kind === "desk" ? notice.subject.cardId : null

  return notice.kind === "needs-you" && notice.eventId.startsWith("desk:desk:")
    ? notice.eventId.slice("desk:".length)
    : null
}

/** Why a commitment notice was sent; the pre-send recheck asks whether that is still true. */
export type CommitmentNoticeReason = "needs-you" | "resolved"

/**
 * A commitment newly waits on the user, or was resolved. One event per revision; the tag keeps one
 * notice per commitment on screen. Opens the commitment in Inbox → Tracking.
 */
export function commitmentNotice(bot: { name: string }, item: Commitment): PushNotice {
  const resolved = item.status === "resolved"
  const search = `filter=commitments&commitment=${item.id}${resolved ? "&closed=true" : ""}`

  return {
    eventId: `commitment:${item.id}:${item.revision}`,
    subject: { kind: "commitment", id: item.id, revision: item.revision },
    kind: resolved ? "outcome" : "needs-you",
    title: clip(
      resolved ? `${bot.name} · ${item.title} resolved` : `${bot.name} needs you · ${item.title}`,
      300,
    ),
    body: clip(item.note, 160),
    url: `/inbox?${search}`,
    tag: `commitment-${item.id}`,
  }
}

/** The reason a stored commitment notice was sent, read from its kind. */
export function commitmentNoticeReason(notice: PushNotice): CommitmentNoticeReason {
  return notice.kind === "needs-you" ? "needs-you" : "resolved"
}

/**
 * A bot answered something on its own (a routine, a webhook, a check-in, another bot): its final
 * message as plain text, linking to the chat. The app skips it while that chat is in front.
 */
export function backgroundNotice(
  bot: { id: number; name: string },
  source: { label: string; threadId: number; turnId: number },
  reply: string,
): PushNotice {
  return {
    kind: "update",
    eventId: `turn:${bot.id}:${source.threadId}:${source.turnId}`,
    subject: { kind: "chat", botId: bot.id, threadId: source.threadId },
    title: clip(`${bot.name} · ${source.label}`, 300),
    body: replyBody(reply) || "Finished.",
    url: `/bots/${bot.id}?thread=${source.threadId}`,
    tag: `chat-${bot.id}-${source.threadId}`,
  }
}

/**
 * The user's own chat turn finished (or failed): its final message as plain text, linking to the
 * chat. Same event id as any turn's notice, so one turn is told once.
 */
export function chatNotice(
  bot: { id: number; name: string },
  source: { threadId: number; turnId: number; failed: boolean },
  reply: string,
): PushNotice {
  return {
    kind: "update",
    eventId: `turn:${bot.id}:${source.threadId}:${source.turnId}`,
    subject: { kind: "chat", botId: bot.id, threadId: source.threadId },
    title: clip(source.failed ? `${bot.name} · reply failed` : `${bot.name} replied`, 300),
    body: replyBody(reply) || (source.failed ? "Open the chat to try again." : "Finished."),
    url: `/bots/${bot.id}?thread=${source.threadId}`,
    tag: `chat-${bot.id}-${source.threadId}`,
  }
}

/**
 * A progress line a bot posted mid-turn (`notify_me`) while nobody had its chat open. One event per
 * call; it shares the chat's tag, so the turn's own notice replaces it on screen.
 */
export function progressNotice(
  bot: { id: number; name: string },
  source: { threadId: number; callId: string },
  message: string,
): PushNotice {
  return {
    kind: "update",
    eventId: `progress:${bot.id}:${source.threadId}:${source.callId}`.slice(0, 500),
    subject: { kind: "chat", botId: bot.id, threadId: source.threadId },
    title: clip(`${bot.name} · progress`, 300),
    body: clip(plainText(message), REPLY_NOTICE_CHARS) || "Still working.",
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

  return {
    kind: "update",
    eventId: `room:${room.id}:${roundId}`,
    title: `${room.name} · ${names.join(", ")} replied`,
    body: clip(replies[0]?.text ?? "", 160) || "New replies.",
    url: `/rooms/${room.id}`,
    tag: `room-${room.id}`,
  }
}
