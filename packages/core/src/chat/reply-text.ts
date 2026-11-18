/**
 * Text an engine streams as the reply. A provider that does not carry tool calls structurally, or a
 * stream that is cut off mid-call, can put a raw JSON fragment in the text channel; that is machine
 * output, not words, and the chat must never show it as the bot's reply.
 */

/** Where the object or array literal that opens `text` ends, or -1 when it never closes. */
function literalEnd(text: string): number {
  let depth = 0
  let quoted = false
  let escaped = false

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]

    if (quoted) {
      if (escaped) escaped = false
      else if (char === "\\") escaped = true
      else if (char === '"') quoted = false

      continue
    }

    if (char === '"') {
      quoted = true

      continue
    }

    if (char === "{" || char === "[") depth += 1
    else if (char === "}" || char === "]") {
      depth -= 1

      if (depth === 0) return index + 1
    }
  }

  return -1
}

/** Whether the text opens an object or array literal, which a reply in words never does. */
function opensLiteral(text: string): boolean {
  const first = text.trimStart().charAt(0)

  return first === "{" || first === "["
}

/**
 * Whether this text is machine output: one JSON literal and nothing else, including a literal the
 * stream cut off. A reply that merely starts with a brace and carries on in words is not. Pure.
 */
export function isMachineOutput(text: string): boolean {
  const trimmed = text.trim()

  if (!opensLiteral(trimmed)) return false

  const end = literalEnd(trimmed)

  return end < 0 || trimmed.slice(end).trim() === ""
}

/**
 * One chunk of engine text: the words to show now, and the text still held back because it may be
 * the start of a literal. A held literal is never shown, whether it turns out to be the whole reply
 * or only the opening of one: the words that follow it are. Pure.
 */
export function showableText(held: string, delta: string): { show: string; held: string } {
  const next = held + delta

  if (!opensLiteral(next)) return { show: next, held: "" }

  const end = literalEnd(next)

  if (end < 0) return { show: "", held: next }

  // A closed literal with nothing after it yet may still be the whole reply, so it waits.
  const rest = next.slice(end)

  return rest.trim() === "" ? { show: "", held: next } : { show: rest.trimStart(), held: "" }
}
