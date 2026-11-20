/** ArrowUp / ArrowDown recall of the prompts already sent in a chat, shell style. Pure. */

import type { ChatMessage } from "@vex/core/chat/messages"
import { isUndefined } from "@vex/core/shared/guards"

/** Which sent prompt the composer shows (0 is the newest) and the exact text it put there. */
export interface RecallState {
  index: number
  shown: string
}

/** Which way a key walks: ArrowUp to older prompts, ArrowDown back to newer ones. */
export type RecallDirection = "older" | "newer"

/** What a step puts in the composer, and the recall state that goes with it (null: not recalling). */
export interface RecallStep {
  state: RecallState | null
  text: string
}

/**
 * The prompts a chat can recall, newest first: the user's own messages with text (not a second
 * opinion's, which have a `speaker`), a prompt sent twice in a row listed once.
 */
export function recallHistory(
  messages: readonly Pick<ChatMessage, "role" | "text" | "speaker">[],
): string[] {
  const history: string[] = []

  // Walks back in place and skips replies before touching their text: a long chat is mostly
  // assistant output, and this runs whenever the sent prompts change.
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]

    if (isUndefined(message) || message.role !== "user" || message.speaker) continue

    const text = message.text.trim()

    if (!text || history.at(-1) === text) continue

    history.push(text)
  }

  return history
}

/**
 * One arrow press. Recall starts only from an empty composer and goes on only while it still shows
 * the recalled text unchanged; otherwise this is null and the key keeps its normal job. Walking
 * newer past the newest prompt returns to the empty draft.
 */
export function recallStep(
  history: readonly string[],
  state: RecallState | null,
  current: string,
  direction: RecallDirection,
): RecallStep | null {
  const showing = state !== null && state.shown === current ? state : null

  if (!showing) {
    const first = history[0]

    if (current !== "" || direction === "newer" || isUndefined(first)) return null

    return { state: { index: 0, shown: first }, text: first }
  }

  if (direction === "newer") {
    const index = showing.index - 1
    const text = history[index]

    if (isUndefined(text)) return { state: null, text: "" }

    return { state: { index, shown: text }, text }
  }

  const index = showing.index + 1
  const text = history[index]

  // At the oldest prompt the key does nothing, rather than moving the caret.
  if (isUndefined(text)) return { state: showing, text: showing.shown }

  return { state: { index, shown: text }, text }
}
