import type { CardDecision, EventRecord } from "@kriyabot/protocol/event-log"
import { isObject, isString } from "@kriyabot/shared/guards"

export type CardState = "open" | "allowed" | "denied" | "expired"

/** An approval card: the projection of an `approval` event and its `answer`. Identity is `id`. */
export interface ApprovalCard {
  id: string
  threadId: number
  turnId: number
  action: string
  detail: string
  /** The call's arguments when the event carries them (Karta's plan cards). */
  input?: unknown
  /** Times in a row the user allowed this tool before; see `suggestsAlways`. */
  allowedBefore?: number
  state: CardState
  openedSeq: number
  closedSeq: number | null
}

export type CardChange =
  | { kind: "open"; card: ApprovalCard }
  | { kind: "close"; id: string; state: Exclude<CardState, "open">; seq: number }
  | { kind: "none" }

const STATE_FOR: Readonly<Record<CardDecision, Exclude<CardState, "open">>> = {
  allow: "allowed",
  always: "allowed",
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
    return {
      kind: "open",
      card: {
        id: event.cardId,
        threadId,
        turnId,
        action: event.action,
        detail: event.detail,
        ...(event.input === undefined ? {} : { input: event.input }),
        ...(event.allowedBefore === undefined ? {} : { allowedBefore: event.allowedBefore }),
        state: "open",
        openedSeq: seq,
        closedSeq: null,
      },
    }
  }

  if (event.type === "answer")
    return { kind: "close", id: event.cardId, state: STATE_FOR[event.decision], seq }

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

  return cards.with(index, { ...card, state: change.state, closedSeq: change.seq })
}

/** How much of a tool call's arguments an approval card shows. */
const CARD_DETAIL_MAX = 4000

function inputText(input: unknown, show: (value: unknown) => string): string {
  if (!isObject(input)) return show(input)

  const entries = Object.entries(input)
  const [only] = entries

  if (entries.length === 1 && only && isString(only[1])) return only[1]

  return entries.map(([key, value]) => `${key}: ${show(value)}`).join("\n")
}

/** One argument's value on a card: text as is, anything else as JSON. */
const showValue = (value: unknown) => (isString(value) ? value : JSON.stringify(value))

/**
 * A tool call's arguments as an approval card shows them: text as text (a skill's markdown reads
 * as markdown, not escaped JSON), other values as JSON, one argument per line.
 */
export function describeToolInput(input: unknown): string {
  const text = inputText(input, showValue)

  return text.length > CARD_DETAIL_MAX ? `${text.slice(0, CARD_DETAIL_MAX)}…` : text
}
