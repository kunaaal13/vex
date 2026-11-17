import type { CallPreview } from "@vex/core/protocol/engine-event"
import type { CardDecision, EventRecord } from "@vex/core/protocol/event-log"
import type { JsonValue } from "@vex/core/protocol/json"
import { isObject, isString, isUndefined } from "@vex/core/shared/guards"

export type CardState = "open" | "allowed" | "denied" | "expired"

/** An approval card: the projection of an `approval` event and its `answer`. Identity is `id`. */
export interface ApprovalCard {
  id: string
  threadId: number
  turnId: number
  action: string
  detail: string
  /** The call's arguments when the event carries them (Vector's plan cards). */
  input?: JsonValue
  /** The call drawn readably (an email, a command, a diff, fields). */
  preview?: CallPreview
  /** Times in a row the user allowed this tool before; see `suggestsAlways`. */
  allowedBefore?: number
  /** The CLI subagent call whose step asked; the chat shows the card inside its row. */
  parentCallId?: string
  state: CardState
  /** The user's words on a denial, when they typed any. */
  reason?: string
  /** A question card's answer (`ask_user`). */
  reply?: string
  openedSeq: number
  closedSeq: number | null
}

export type CardChange =
  | { kind: "open"; card: ApprovalCard }
  | {
      kind: "close"
      id: string
      state: Exclude<CardState, "open">
      seq: number
      reason: string | undefined
      reply: string | undefined
    }
  | { kind: "none" }

const STATE_FOR: Readonly<Record<CardDecision, Exclude<CardState, "open">>> = {
  allow: "allowed",
  always: "allowed",
  turn: "allowed",
  deny: "denied",
  expired: "expired",
}

/** After this many approvals in a row of one tool, its card suggests Always allow. */
export const SUGGEST_ALWAYS_AFTER = 3

/** Whether an open card should offer Always allow first: the user keeps allowing this tool. */
export function suggestsAlways(card: ApprovalCard): boolean {
  return card.state === "open" && (card.allowedBefore ?? 0) >= SUGGEST_ALWAYS_AFTER
}

/** The single card projection rule, shared by the BotAgent's `cards` table and the browser. */
export function cardChangeFor(record: EventRecord): CardChange {
  const { event, seq, threadId, turnId } = record

  if (event.type === "approval") {
    const card: ApprovalCard = {
      id: event.cardId,
      threadId,
      turnId,
      action: event.action,
      detail: event.detail,
      state: "open",
      openedSeq: seq,
      closedSeq: null,
    }

    if (!isUndefined(event.input)) card.input = event.input

    if (!isUndefined(event.preview)) card.preview = event.preview

    if (!isUndefined(event.allowedBefore)) card.allowedBefore = event.allowedBefore

    if (!isUndefined(event.parentCallId)) card.parentCallId = event.parentCallId

    return { kind: "open", card }
  }

  if (event.type === "answer") {
    return {
      kind: "close",
      id: event.cardId,
      state: STATE_FOR[event.decision],
      seq,
      reason: event.reason,
      reply: event.reply,
    }
  }

  return { kind: "none" }
}

/** Folds one event into an in-memory card list (browser side); unchanged lists come back as is. */
export function reduceCards(
  cards: readonly ApprovalCard[],
  record: EventRecord,
): readonly ApprovalCard[] {
  const change = cardChangeFor(record)

  if (change.kind === "open") return [...cards, change.card]

  if (change.kind === "none") return cards

  const index = cards.findLastIndex((card) => card.id === change.id && card.state === "open")
  const card = cards[index]

  if (!card) return cards

  const closed: ApprovalCard = { ...card, state: change.state, closedSeq: change.seq }

  if (!isUndefined(change.reason)) closed.reason = change.reason

  if (!isUndefined(change.reply)) closed.reply = change.reply

  return cards.with(index, closed)
}

/** What the model reads as the result of a call the user denied, with their words when given. */
export function deniedToolOutput(reason: string | undefined): string {
  if (isUndefined(reason)) {
    return "The user declined this tool for now. Do not call it again this turn; answer without it."
  }

  return `The user declined this tool and said: "${reason}". Do not call it again this turn; take what they said into account and answer without it.`
}

/**
 * The message a CLI agent gets right after its own permission ask was denied with a reason: ACP's
 * permission answer has no room for words, so they follow as the user's own steering message.
 */
export function denialSteerText(title: string, reason: string): string {
  return `I denied "${title}". My reason: ${reason}`
}

/** One argument's value on a card: text as is, anything else as JSON. */
const showValue = (value: JsonValue) => (isString(value) ? value : JSON.stringify(value))

/** How much of a tool call's arguments an approval card shows. */
const CARD_DETAIL_MAX = 4000

function inputText(input: JsonValue): string {
  if (!isObject(input)) return showValue(input)

  const entries = Object.entries(input)
  const [only] = entries

  if (entries.length === 1 && only && isString(only[1])) return only[1]

  return entries.map(([key, value]) => `${key}: ${showValue(value)}`).join("\n")
}

/**
 * A tool call's arguments as an approval card shows them: text as text (a skill's markdown reads
 * as markdown, not escaped JSON), other values as JSON, one argument per line.
 */
export function describeToolInput(input: JsonValue): string {
  const text = inputText(input)

  return text.length > CARD_DETAIL_MAX ? `${text.slice(0, CARD_DETAIL_MAX)}…` : text
}
