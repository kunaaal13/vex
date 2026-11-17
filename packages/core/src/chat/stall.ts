import type { PlanView } from "./plans"

/**
 * Continuing a foreground chat turn that stopped before the work was done: open plan steps left,
 * a last line that only announces the next step ("Let me check the logs."), a bare "Shall I
 * continue?", or tool calls with no words after them (unless the last one was a reaction). A phrase that waits on the user or on time
 * ("once you approve", "tomorrow"), a declined card or a question nobody answered means the stop
 * was meant. Each continuation is a new turn named
 * by a client id that carries the request it continues and its count, at most
 * `MAX_CONTINUATIONS` per request. Pure.
 */

/** Automatic continuations one user request may get. */
export const MAX_CONTINUATIONS = 2

/** The message each continuation sends. */
export const CONTINUE_PROMPT = "Carry on with the remaining steps."

/** Why a finished turn counts as stalled. */
export type StallReason = "plan" | "announce" | "permission" | "silent"

/** What a finished turn left behind, as the stall check reads it. */
export interface TurnEnding {
  /** The turn's last assistant message with words in it ("" when there was none). */
  reply: string
  /** A tool call came after that message, so the turn ended on a call. */
  toolAfterReply: boolean
  /** The turn's latest plan, if it posted one. */
  plan: PlanView["entries"] | null
  /** The user denied a call or declined a question in this turn: they steered it, so no push on. */
  userDeclined: boolean
  /** The turn's last call put a reaction on the user's message (`react`): that was the answer. */
  endedOnReaction: boolean
  /** A question card (`ask_user`) in this turn closed with nobody answering it: the turn waits on them. */
  questionUnanswered: boolean
}

/** Words that mean the bot is waiting on purpose: on the user, on time, or on someone else. */
const WAITING =
  /\b(?:once you(?:'ve| have)?|when you(?:'re| are)? ready|after you|let me know|your (?:approval|confirmation|go-ahead|ok)|tomorrow|later today|next week|in the morning|wait(?:ing)? (?:for|on) (?:you|your))\b/i

/** A bare question asking leave to go on, with nothing else in it. */
const PERMISSION =
  /^(?:(?:shall|should|can|may) i|do you want me to|would you like me to|(?:you )?want me to|ok(?:ay)? (?:for me )?to|ready for me to)\s+(?:continue|proceed|go ahead|go on|keep going|carry on|move on)(?:\s+with (?:the )?(?:rest|remaining steps|next steps?|remaining work))?(?:\s+now)?\s*\?$/i

/** A line that only says what the bot is about to do next. */
const ANNOUNCE =
  /^(?:(?:ok(?:ay)?|now|next|first|great|alright|good)[,.!]?\s+)*(?:let me|let's|i'll|i will|i'm going to|i am going to)\s+(?:now\s+|next\s+|first\s+|quickly\s+|also\s+|go\s+(?:and\s+)?)?(?:check|look|query|run|read|open|search|fetch|find|try|start|review|inspect|verify|test|update|fix|create|write|edit|install|pull|grab|dig|explore|investigate|examine|analy[sz]e|scan|compare|build|call|list|load|gather|collect|go through|work through|continue|proceed)\b[^?]*[.:…]$/i

/** Announce lines longer than this read as a summary, not a step about to start. */
const ANNOUNCE_MAX_CHARS = 200

/** The reply's last sentence, without Markdown emphasis or list marks. */
function lastSentence(reply: string): string {
  const line =
    reply
      .trim()
      .split("\n")
      .findLast((text) => text.trim() !== "") ?? ""

  const plain = line
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    .replaceAll(/[*_`]/g, "")
    .trim()

  return plain.split(/(?<=[.!?])\s+/).findLast((text) => text !== "") ?? ""
}

/** Why the turn stalled, or null when it ended as it meant to. */
export function stallReason(ending: TurnEnding): StallReason | null {
  // Carrying on would act on an answer the user never gave.
  if (ending.userDeclined || ending.questionUnanswered) return null

  const reply = ending.reply.trim()

  if (WAITING.test(reply)) return null

  if (ending.toolAfterReply) return ending.endedOnReaction ? null : "silent"

  if (reply === "") return null

  const last = lastSentence(reply)

  if (PERMISSION.test(last)) return "permission"

  // Any other question is for the user to answer.
  if (last.endsWith("?")) return null

  if (ending.plan?.some((entry) => entry.status !== "completed")) return "plan"

  if (last.length <= ANNOUNCE_MAX_CHARS && ANNOUNCE.test(last)) return "announce"

  return null
}

const CLIENT_ID = /^continue:(\d+):(\d+)$/

/** The client id of continuation `count` (1-based) for the request that started in turn `origin`. */
export function continuationClientId(origin: number, count: number): string {
  return `continue:${origin}:${count}`
}

/** The next continuation after `turnId` (whose message had `clientId`), or null when used up. */
export function nextContinuation(
  turnId: number,
  clientId: string | null,
): { clientId: string; count: number } | null {
  const match = clientId ? CLIENT_ID.exec(clientId) : null
  const origin = match ? Number(match[1]) : turnId
  const count = match ? Number(match[2]) + 1 : 1

  if (count > MAX_CONTINUATIONS) return null

  return { clientId: continuationClientId(origin, count), count }
}
