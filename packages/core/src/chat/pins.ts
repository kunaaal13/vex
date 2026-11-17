/**
 * Pinned messages: which message a bot's `pin_message` means, and the excerpt the header's list
 * shows. Pure.
 */

/** The most pins one bot keeps across its chats; pinning past it asks to unpin one first. */
export const MAX_PINS = 100

/** Characters of a message the pin list shows. */
export const PIN_EXCERPT_CHARS = 200

/** A message as `pin_message` picks among them: its identity, author and text. */
export interface PinCandidate {
  seq: number
  role: "user" | "assistant"
  text: string
}

/** Text with runs of whitespace as one space, trimmed. */
const flat = (text: string) => text.replaceAll(/\s+/g, " ").trim()

/** A message's text as the pin list shows it: one line, cut at `PIN_EXCERPT_CHARS` with "…". */
export function pinExcerpt(text: string): string {
  const line = flat(text)

  return line.length > PIN_EXCERPT_CHARS ? `${line.slice(0, PIN_EXCERPT_CHARS - 1)}…` : line
}

/**
 * The message `pin_message` pins, from a chat's messages in order: the newest one containing
 * `quote` (any case, any spacing), or without a quote the user's newest message. Undefined when
 * none matches.
 */
export function pinTarget(
  messages: readonly PinCandidate[],
  quote: string | undefined,
): PinCandidate | undefined {
  const wanted = flat(quote ?? "").toLowerCase()

  if (!wanted) return messages.findLast((message) => message.role === "user")

  return messages.findLast((message) => flat(message.text).toLowerCase().includes(wanted))
}
