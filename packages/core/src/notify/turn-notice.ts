/** Whether a finished turn tells the user, and with which of its messages. Pure. */

/** How a bot's turn ended, as far as telling the user goes. */
export interface TurnEnd {
  /** Tasks it handed other bots are still out: the turn their answers start tells the user. */
  waiting: boolean
  /** Nothing worth telling: a quiet check-in, or a reply another bot, a room or the hub reports. */
  silent: boolean
  /** A background reply past the bot's daily push cap; it still lands in the chat and Inbox. */
  capped: boolean
}

/**
 * Whether a finished turn sends a notice. Whether the user is looking at that chat is the app's
 * call when the notice arrives, so it is not asked here.
 */
export function turnNoticeNeeded(end: TurnEnd): boolean {
  if (end.waiting) return false

  return !end.silent && !end.capped
}

/**
 * The text a turn's notice and fallback card show: its final assistant message with words in it,
 * not every message the turn wrote around its tool calls. Empty when it said nothing.
 */
export function finalReply(
  messages: readonly { turnId: number; role: "user" | "assistant"; text: string }[],
  turnId: number,
): string {
  const last = messages.findLast(
    (message) =>
      message.turnId === turnId && message.role === "assistant" && message.text.trim() !== "",
  )

  return last?.text.trim() ?? ""
}
