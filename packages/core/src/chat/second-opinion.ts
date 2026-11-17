import { MAX_GUEST_BRIEF, type OpinionPhase } from "@vex/core/chat/second-opinion-schema"

import type { ChatMessage } from "./messages"

/**
 * Second opinion, pure: the round state machine, what the guest reads each round (within budget),
 * how the guest's words reach the host's model, and the conclusions prompt.
 */

/** Rounds a second opinion runs before only Close is left. */
export const MAX_OPINION_ROUNDS = 3

/** What the guest is asked when the user typed no question. */
export const REVIEW_LAST_ANSWER =
  "Review the last answer in this chat: what is right, what is wrong or missing, and what you would do instead."

/** Where one second opinion stands. `failed`: why the guest's last answer did not come. */
export interface OpinionState {
  phase: OpinionPhase
  round: number
  failed: string | null
}

/** What moves a second opinion along. `restarted`: the bot restarted while it ran. */
export type OpinionEvent =
  | { type: "guest_answered" }
  | { type: "guest_failed"; reason: string }
  | { type: "host_answered" }
  | { type: "continue" }
  | { type: "close" }
  | { type: "concluded" }
  | { type: "restarted" }

/** A new second opinion: the guest answers round 1. */
export const OPENING: OpinionState = { phase: "guest", round: 1, failed: null }

/** What a restart says about a guest answer it cut off. */
export const CUT_OFF = "The answer was cut off by a restart. Continue to ask again."

/** Whether the second opinion is still running or waiting (not closing or closed). */
const isOpen = (phase: OpinionPhase) => phase === "guest" || phase === "host" || phase === "waiting"

/** The next state after `event`, or null when the event does not apply now. */
export function nextOpinion(state: OpinionState, event: OpinionEvent): OpinionState | null {
  switch (event.type) {
    case "guest_answered": {
      return state.phase === "guest" ? { ...state, phase: "host", failed: null } : null
    }

    case "guest_failed": {
      return state.phase === "guest" ? { ...state, phase: "waiting", failed: event.reason } : null
    }

    case "host_answered": {
      return state.phase === "host" ? { ...state, phase: "waiting" } : null
    }

    case "continue": {
      return continued(state)
    }

    case "close": {
      return isOpen(state.phase) ? { ...state, phase: "closing", failed: null } : null
    }

    case "concluded": {
      return state.phase === "closing" ? { ...state, phase: "closed" } : null
    }
  }

  return restarted(state)
}

/** Continue: ask again after a failed answer, else the next round while rounds are left. */
function continued(state: OpinionState): OpinionState | null {
  if (state.phase !== "waiting") return null

  if (state.failed !== null) return { ...state, phase: "guest", failed: null }

  if (state.round >= MAX_OPINION_ROUNDS) return null

  return { phase: "guest", round: state.round + 1, failed: null }
}

/** A restart ends whatever turn ran: the guest's answer is lost, the host's reply stands. */
function restarted(state: OpinionState): OpinionState | null {
  if (state.phase === "guest") return { ...state, phase: "waiting", failed: CUT_OFF }

  if (state.phase === "host") return { ...state, phase: "waiting" }

  return null
}

/** Whether Continue does anything now. */
export function canContinue(state: OpinionState): boolean {
  return nextOpinion(state, { type: "continue" }) !== null
}

/** "Codex · gpt-5.5", or the engine alone when the CLI keeps its own default model. */
export function guestModelLabel(engine: string, model: string): string {
  return model === "default" ? engine : `${engine} · ${model}`
}

/** What one round's brief is built from. */
export interface GuestBriefInput {
  hostName: string
  guestName: string
  round: number
  /** The user's question; empty asks for a review of the last answer. */
  question: string
  /** Round 1: the chat so far (`transcriptForCli` with the host's name). */
  transcript: string
  /** Later rounds: the chat's messages since the guest's last answer. */
  since: readonly ChatMessage[]
}

/** The most of one message a later round's brief keeps. */
const SINCE_MESSAGE_CHARS = 6_000

/** Room the brief keeps for its own framing around the transcript and question. */
const FRAMING_CHARS = 1_500

const cut = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max)} […cut]` : text

/** `text`'s newest `max` characters, marked where the start was left out. */
const tail = (text: string, max: number) =>
  text.length > max ? `[…earlier part left out…]\n${text.slice(text.length - max)}` : text

/**
 * What the guest reads for one round, at most `MAX_GUEST_BRIEF` characters. Round 1 carries the
 * chat so far and the question; later rounds what the host and the user said since. Every round
 * restates that the guest only reads and answers once.
 */
export function guestBrief(input: GuestBriefInput): string {
  const { hostName, guestName, round } = input
  const rule =
    "You are a read-only guest: you may read and look things up, but change nothing and run nothing that changes anything. Answer once, in words."

  if (round === 1) {
    const question = cut(input.question.trim() || REVIEW_LAST_ANSWER, 4_000)
    const room = MAX_GUEST_BRIEF - FRAMING_CHARS - question.length

    return [
      `[Second opinion] The user is working with ${hostName} in a chat and asked you, ${guestName}, for a second opinion. ${rule} Say where you agree, what is wrong or missing, and what you would do instead. Be concise.`,
      `[The chat so far, ${hostName}'s side:]\n${tail(input.transcript.trim() || "(nothing yet)", room)}`,
      `[The question:]\n${question}`,
    ].join("\n\n")
  }

  const room = MAX_GUEST_BRIEF - FRAMING_CHARS
  const lines = newestThatFit(
    input.since.flatMap((message) =>
      message.status === "done" && message.text.trim()
        ? [`${speakerLabel(message, hostName)}: ${cut(message.text, SINCE_MESSAGE_CHARS)}`]
        : [],
    ),
    room,
  )

  return [
    `[Second opinion, round ${round} of ${MAX_OPINION_ROUNDS}] Since your last answer:`,
    lines.length > 0 ? lines.join("\n\n") : "(nothing new was said)",
    `Answer once more: where you now agree, where you still differ and why. ${rule}`,
  ].join("\n\n")
}

/** As many lines as fit in `budget`, newest kept, in their original order. */
function newestThatFit(lines: readonly string[], budget: number): string[] {
  const kept: string[] = []
  let used = 0

  for (const line of lines.toReversed()) {
    if (used + line.length > budget) break

    kept.unshift(line)
    used += line.length
  }

  return kept
}

/** Who said a message, for transcripts: the user, the assistant, a guest or the conclusions. */
export function speakerLabel(message: ChatMessage, assistant: string): string {
  if (message.speaker?.kind === "guest") return `${message.speaker.name} (second opinion)`

  if (message.speaker?.kind === "conclusions") return "Conclusions"

  return message.role === "user" ? "User" : assistant
}

/**
 * A message's text as the host's model reads it: a guest's answer says whose view it is and asks
 * for one response; conclusions read as information. The user's own messages are unchanged.
 */
export function spokenText(message: ChatMessage): string {
  const speaker = message.speaker

  if (speaker?.kind === "guest") {
    const asked = speaker.question ? ` The user asked it: "${cut(speaker.question, 600)}"` : ""

    return `[Second opinion from ${speaker.name} (${speaker.model}), round ${speaker.round}. This is another assistant's view, not the user's.${asked} Respond once: where you agree, what you would change in your answer and why. The user decides what happens next.]\n\n${message.text}`
  }

  if (speaker?.kind === "conclusions") {
    return `[Conclusions of the second opinion with ${speaker.name} · information]\n${message.text}`
  }

  return message.text
}

/** The most of the exchange the conclusions call reads, newest kept. */
const CONCLUSIONS_INPUT_CHARS = 24_000

/**
 * The prompt for a closed second opinion's conclusions: the exchange from the guest's first answer
 * on, newest kept. Null when the guest never answered (nothing to conclude).
 */
export function conclusionsPrompt(
  hostName: string,
  guestName: string,
  exchange: readonly ChatMessage[],
): string | null {
  if (!exchange.some((message) => message.speaker?.kind === "guest")) return null

  const text = exchange
    .flatMap((message) =>
      message.status === "done" && message.text.trim()
        ? [`${speakerLabel(message, hostName)}: ${message.text}`]
        : [],
    )
    .join("\n\n")

  return [
    `Two assistants, ${hostName} and ${guestName}, compared views for a user. Write the conclusions for the user in at most 5 short bullet points: where they agree, where they still differ, and what the user should decide or do next. Use only what is in the exchange. No heading, no preamble.`,
    `The exchange:\n${tail(text, CONCLUSIONS_INPUT_CHARS)}`,
  ].join("\n\n")
}

/** Conclusions when the summary call fails: the host's last word on it, cut short. */
export function fallbackConclusions(
  hostName: string,
  exchange: readonly ChatMessage[],
): string | null {
  const last = exchange.findLast(
    (message) => message.role === "assistant" && message.status === "done" && message.text.trim(),
  )

  return last ? `${hostName}'s last word: ${cut(last.text.trim(), 600)}` : null
}
