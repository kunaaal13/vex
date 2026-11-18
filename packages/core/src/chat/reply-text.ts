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

/** Whether the text might open an object or array literal. */
function opensLiteral(text: string): boolean {
  const first = text.trimStart().charAt(0)

  return first === "{" || first === "["
}

function isJsonLiteral(text: string): boolean {
  try {
    JSON.parse(text)

    return true
  } catch {
    return false
  }
}

/**
 * Whether this text is machine output: one JSON literal and nothing else, including a literal the
 * stream cut off after opening an object or a structured array.
 */
export function isMachineOutput(text: string): boolean {
  const trimmed = text.trim()

  if (!opensLiteral(trimmed)) return false

  const end = literalEnd(trimmed)

  if (end < 0) return /^(?:\{\s*"|\[\s*(?:\[|\{|"))/u.test(trimmed)

  return end === trimmed.length && isJsonLiteral(trimmed)
}

/**
 * One chunk of engine text: the words to show now, and the text still held back because it may be
 * the start of a literal. Keep Markdown and prose intact, including words following a JSON literal.
 */
export function showableText(held: string, delta: string): { show: string; held: string } {
  const next = held + delta
  const trimmed = next.trimStart()

  if (!opensLiteral(trimmed)) return { show: next, held: "" }

  const end = literalEnd(trimmed)

  if (end < 0) return { show: "", held: next }

  const candidate = trimmed.slice(0, end)
  const rest = trimmed.slice(end)

  // A Markdown label like [1] can also be valid JSON.
  const label = candidate.startsWith("[") && !/^\[\s*(?:\[|\{|")/u.test(candidate)

  if (
    !isJsonLiteral(candidate) ||
    (candidate.startsWith("[") && /^[([:]/u.test(rest)) ||
    (label && rest.trim() !== "")
  ) {
    return { show: next, held: "" }
  }

  // A closed literal with nothing after it yet may still be the whole reply, so it waits.
  return rest.trim() === "" ? { show: "", held: next } : { show: rest.trimStart(), held: "" }
}
