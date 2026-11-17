import type { ChatMessage } from "./messages"
import type { ToolCallView } from "./tool-calls"
import { readUserError } from "./user-errors"

/**
 * What retrying a failed reply sends. `again` resends the request as it was; `continue` is for a
 * turn that already used tools, where resending could repeat what they did (a file written, a
 * message sent), so the bot checks what happened first and finishes the rest.
 */
export interface RetryPlan {
  kind: "again" | "continue"
  text: string
}

/** Longest error summary quoted in a continuation. */
const ERROR_CHARS = 160

/** True when the turn called any tool, finished or not; CLI tool activity counts too. */
export function turnRanTools(turnId: number, calls: readonly ToolCallView[]): boolean {
  return calls.some((call) => call.turnId === turnId)
}

/** The failure's first sentence, short enough to quote back to the bot. */
function shortError(failed: ChatMessage): string {
  const { message, ref } = readUserError(failed.text)
  const sentence = /^.*?[.!?](?=\s|$)/.exec(message)?.[0] ?? message
  const words = sentence.trim().slice(0, ERROR_CHARS)

  return words || ref || "unknown error"
}

/** The message that asks the bot to finish a turn that stopped partway, without redoing steps. */
export function continuationText(failed: ChatMessage): string {
  return [
    `The last attempt stopped partway (${shortError(failed)}).`,
    "Before doing anything, check what already happened (files written, messages sent, the tool results above) and don't repeat steps that worked.",
    "Then finish my original request.",
  ].join(" ")
}

/**
 * How to retry a failed reply: a turn that ran tools continues, any other sends its request
 * again. Null when no request precedes the failure.
 */
export function retryPlan(
  failed: ChatMessage,
  messages: readonly ChatMessage[],
  calls: readonly ToolCallView[],
): RetryPlan | null {
  if (turnRanTools(failed.turnId, calls)) {
    return { kind: "continue", text: continuationText(failed) }
  }

  const request =
    messages.findLast((message) => message.role === "user" && message.turnId === failed.turnId) ??
    messages.findLast((message) => message.role === "user" && message.firstSeq < failed.firstSeq)

  return request ? { kind: "again", text: request.text } : null
}
