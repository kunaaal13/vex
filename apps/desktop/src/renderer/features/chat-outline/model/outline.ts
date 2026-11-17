import type { ChatMessage } from "@vex/core/chat/messages"
import type { TurnTime } from "@vex/core/chat/turn-times"
import { readUserError } from "@vex/core/chat/user-errors"
import { withoutCliNotices } from "@vex/core/engines/acp-events"
import { isQuietReply } from "@vex/core/routines/watch"

/** One user message in the outline: what they asked, how the bot began to answer, and when. */
export interface OutlineTurn {
  /** The user message's `firstSeq`, its identity in the chat and its scroll anchor. */
  seq: number
  ask: string
  /** The start of the bot's reply; empty until it writes. */
  reply: string
  /** When the message's turn started, in ms; null when the turn's timing has not arrived. */
  at: number | null
}

/** Where a user message sits against the band of the scroller above its reading line. */
export type TurnPlace = "above" | "in" | "below"

/** At most this many characters of a message go into a peek. */
const SNIPPET_CHARS = 160

/** `text` as one plain line: markdown markers dropped, whitespace collapsed, capped. */
export function snippet(text: string, max = SNIPPET_CHARS): string {
  const plain = text
    .replaceAll(/```[^\n]*/g, " ")
    .replaceAll(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replaceAll(/^\s{0,3}(?:#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replaceAll(/[*_`~]+/g, "")
    .replaceAll(/\s+/g, " ")
    .trim()

  return plain.length > max ? `${plain.slice(0, max - 1).trimEnd()}…` : plain
}

/** What a user message says in the outline: its text, else the files it carried. */
function askOf(message: ChatMessage): string {
  const text = snippet(message.text)

  if (text) return text

  const files = message.attachments?.length ?? 0

  if (files === 1) return "1 file"

  return files > 1 ? `${files} files` : "Empty message"
}

/** What a bot message says in the outline, or empty when it has nothing worth showing yet. */
function replyOf(message: ChatMessage): string {
  if (message.status === "done" && isQuietReply(message.text))
    return "Checked in: nothing to report."

  if (message.status !== "error") return snippet(withoutCliNotices(message.text))

  const failure = readUserError(message.text)

  return snippet(withoutCliNotices(failure.reply)) || "The reply failed."
}

interface Preview {
  role: ChatMessage["role"]
  text: string
  status: ChatMessage["status"]
  files: number
  value: string
}

const previews = new WeakMap<ChatMessage, Preview>()

function previewOf(message: ChatMessage): string {
  const files = message.attachments?.length ?? 0
  const cached = previews.get(message)

  if (
    cached &&
    cached.role === message.role &&
    cached.text === message.text &&
    cached.status === message.status &&
    cached.files === files
  )
    return cached.value

  const value = message.role === "user" ? askOf(message) : replyOf(message)

  previews.set(message, {
    role: message.role,
    text: message.text,
    status: message.status,
    files,
    value,
  })

  return value
}

/**
 * The chat's user messages in order, each with the first reply after it. A message steered into a
 * running turn gets the reply written after it, not the one before.
 */
export function outlineTurns(
  messages: readonly ChatMessage[],
  turnTimes: readonly TurnTime[],
): OutlineTurn[] {
  const startedAt = new Map(turnTimes.map((time) => [time.turnId, time.startedAt]))
  const turns: OutlineTurn[] = []

  for (const message of messages) {
    const last = turns.at(-1)

    if (message.role === "user") {
      turns.push({
        seq: message.firstSeq,
        ask: previewOf(message),
        reply: "",
        at: startedAt.get(message.turnId) ?? null,
      })
    } else if (last && !last.reply) {
      last.reply = previewOf(message)
    }
  }

  return turns
}

/** Each message as its own mark, for rooms where replies can also be bookmarked. */
export function outlineMessages(
  messages: readonly ChatMessage[],
  turnTimes: readonly TurnTime[],
): OutlineTurn[] {
  const startedAt = new Map(turnTimes.map((time) => [time.turnId, time.startedAt]))

  return messages.map((message) => ({
    seq: message.firstSeq,
    ask: message.role === "user" ? previewOf(message) : "",
    reply: message.role === "assistant" ? previewOf(message) : "",
    at: startedAt.get(message.turnId) ?? null,
  }))
}

/** Where an observed message sits: in the observed band, or which side of it. */
export function placeOf(intersecting: boolean, top: number, rootTop: number): TurnPlace {
  if (intersecting) return "in"

  return top < rootTop ? "above" : "below"
}

/**
 * The one turn being read: the last user message that has reached the reading line (places are
 * measured against the scroller's band above that line), else the first message.
 */
export function currentTurn(
  order: readonly number[],
  places: ReadonlyMap<number, TurnPlace>,
): number | undefined {
  let current = order[0]

  for (const seq of order) {
    const place = places.get(seq)

    if (place === "above" || place === "in") current = seq
  }

  return current
}

/** A peek's time: the clock time on the day it was sent, else the date. */
export function peekTime(at: number, now: number, locale?: string): string {
  const sent = new Date(at)

  if (sent.toDateString() === new Date(now).toDateString()) {
    return sent.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })
  }

  return sent.toLocaleDateString(locale, { month: "short", day: "numeric" })
}
