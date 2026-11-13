import type { ChatMessage } from "@kriyabot/chat/messages"
import type { TurnTime } from "@kriyabot/chat/turn-times"
import { readUserError } from "@kriyabot/chat/user-errors"
import { withoutCliNotices } from "@kriyabot/engines/acp-events"
import { isQuietReply } from "@kriyabot/routines/watch"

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

/** One bar of the outline: a turn, or a run of neighbouring turns when the chat has many. */
export interface OutlineBar {
  /** The run's first turn: the bar peeks at it and jumps to it. */
  turn: OutlineTurn
  /** Every turn the bar stands for, in order. */
  seqs: readonly number[]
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
        ask: askOf(message),
        reply: "",
        at: startedAt.get(message.turnId) ?? null,
      })
    } else if (last && !last.reply) {
      last.reply = replyOf(message)
    }
  }

  return turns
}

/**
 * At most `max` bars for `turns`: one per turn when they fit, else neighbouring turns share a bar,
 * spread evenly so the first and last turn always have one.
 */
export function condenseTurns(turns: readonly OutlineTurn[], max: number): OutlineBar[] {
  const count = Math.min(turns.length, Math.max(1, max))
  const bars: OutlineBar[] = []

  for (let index = 0; index < count; index++) {
    const start = Math.floor((index * turns.length) / count)
    const end = Math.floor(((index + 1) * turns.length) / count)
    const run = turns.slice(start, end)
    const [first] = run

    if (first) bars.push({ turn: first, seqs: run.map((turn) => turn.seq) })
  }

  return bars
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
