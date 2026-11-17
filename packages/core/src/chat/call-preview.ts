import type { CallPreview, FileDiff, ToolKind } from "@vex/core/protocol/engine-event"
import type { JsonValue } from "@vex/core/protocol/json"
import { isObject, isString } from "@vex/core/shared/guards"
import { z } from "zod"

/**
 * A tool call drawn the way a person reads it, for its approval card: an email as an email, a
 * command as a command, an edit as a diff, anything else as labelled fields. Pure.
 */

/** The most fields and characters per field a fields preview shows. */
const MAX_FIELDS = 8
const MAX_FIELD_TEXT = 600

/** A list of addresses (or one) as one line. */
const Addresses = z
  .union([z.string(), z.array(z.string())])
  .transform((value) => (isString(value) ? value : value.join(", ")))

/** Arguments that read as an outgoing email: recipients, a subject and a body. */
const EmailInput = z.object({
  to: Addresses,
  cc: Addresses.optional(),
  subject: z.string(),
  body: z.string(),
})

/** A shell command, as a string or an argv. */
const CommandInput = z.object({
  command: z.union([z.string(), z.array(z.string())]),
})

/** `snake_case` or `camelCase` as words: "reply to message id". */
function fieldLabel(key: string): string {
  const words = key
    .replaceAll(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll(/[_-]+/g, " ")
    .trim()
    .toLowerCase()

  return words.charAt(0).toUpperCase() + words.slice(1)
}

/** One argument's value as text: strings as they are, anything else as JSON, capped. */
function fieldValue(value: unknown): string {
  const text = isString(value) ? value : JSON.stringify(value)

  return text.length > MAX_FIELD_TEXT ? `${text.slice(0, MAX_FIELD_TEXT)}…` : text
}

/** A built-in or MCP call's preview: an email when it reads as one, else its fields. */
export function toolCallPreview(input: JsonValue): CallPreview | null {
  const email = EmailInput.safeParse(input)

  if (email.success) {
    const { to, cc, subject, body } = email.data
    const preview: CallPreview = { kind: "email", to, subject, body }

    if (cc) preview.cc = cc

    return preview
  }

  if (!isObject(input)) return null

  const fields = Object.entries(input)
    .slice(0, MAX_FIELDS)
    .map(([key, value]) => ({ label: fieldLabel(key), value: fieldValue(value) }))

  return fields.length > 0 ? { kind: "fields", fields } : null
}

/** A CLI's own permission ask: its command, or the files it would change. */
export function cliCallPreview(ask: {
  kind: ToolKind
  input: unknown
  diffs: readonly FileDiff[]
}): CallPreview | null {
  if (ask.kind === "execute") {
    const parsed = CommandInput.safeParse(ask.input)

    if (!parsed.success) return null

    const { command } = parsed.data

    return { kind: "command", command: isString(command) ? command : command.join(" ") }
  }

  return ask.diffs.length > 0 ? { kind: "diff", diffs: [...ask.diffs] } : null
}

/** The approve button's words: what allowing actually does. */
export function approveLabel(preview: CallPreview | undefined): string {
  if (preview?.kind === "email") return "Send email"

  if (preview?.kind === "command") return "Run command"

  if (preview?.kind === "diff") return preview.diffs.length > 1 ? "Apply edits" : "Apply edit"

  return "Allow once"
}
