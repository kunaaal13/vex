import type { PendingConsent, StandingPermission } from "@vex/core/protocol/permissions"
import { isArray, isBoolean, isNull, isNumber, isObject, isString } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"

import { clip, oneLine } from "../utils/text"

/** One observation from the thread timeline used to evaluate permission context. */
export interface HistoryObservation {
  role: "user" | "assistant" | "tool" | "system"
  text: string
  untrusted: boolean
  toolName?: string
}

/** Full trusted-vs-untrusted context gathered before running a tool or CLI action. */
export interface PermissionEvalContext {
  botId: number
  botName: string
  threadId: number
  turnId: number
  channel: string
  background: boolean
  trustedUserMessages: readonly string[]
  /** The authenticated message that opened this turn; empty for a background or synthetic wake. */
  currentInstruction?: string
  untrustedObservations: readonly string[]
  /**
   * Whether this turn has read text from outside Vex and the person (an untrusted tool's output,
   * a webhook, another bot). Absent means the same as having any `untrustedObservations`.
   */
  readExternalContent?: boolean
  history: readonly HistoryObservation[]
  standingPermissions: readonly StandingPermission[]
  /** Action classes the owner turned on with the older per-class rule mode, until migrated. */
  ownerAllowedClasses?: readonly string[]
  pendingConsents: readonly PendingConsent[]
  denialsThisTurn: number
}

const UNTRUSTED_EXACT_TOOLS = new Set([
  "web_search",
  "web_fetch",
  "url_check",
  "file_read",
  "read_file",
  "email_read",
  "webhook_read",
])

/**
 * Deterministic JSON serialization (sorted object keys) so argument hashes match identically
 * across retries, channels, and Durable Object restarts. Pure.
 */
export function canonicalJson(value: JsonValue): string {
  if (isNull(value) || isBoolean(value) || isNumber(value) || isString(value)) {
    return JSON.stringify(value)
  }

  if (isArray(value)) {
    const parts: string[] = []

    for (const item of value) {
      parts.push(canonicalJson(item))
    }

    return `[${parts.join(",")}]`
  }

  if (isObject(value)) {
    const keys = Object.keys(value).toSorted()
    const pairs: string[] = []

    for (const key of keys) {
      const entry = value[key]

      if (entry !== undefined) {
        pairs.push(`${JSON.stringify(key)}:${canonicalJson(entry)}`)
      }
    }

    return `{${pairs.join(",")}}`
  }

  return "null"
}

/** SHA-256 hex digest of any UTF-8 string using Web Crypto. Pure. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text)
  const digest = await crypto.subtle.digest("SHA-256", bytes)
  const hex: string[] = []

  for (const byte of new Uint8Array(digest)) {
    hex.push(byte.toString(16).padStart(2, "0"))
  }

  return hex.join("")
}

/** Proposal-binding hash covering both the tool name and its exact canonicalized arguments. Pure. */
export async function argsHash(toolName: string, input: JsonValue): Promise<string> {
  return sha256Hex(`${toolName}\n${canonicalJson(input)}`)
}

/**
 * The payload a grant is bound to: the call's own arguments plus the executor-supplied fields that
 * change what actually runs (a CLI's kind, its scope or files, a browser target). A CLI's raw input
 * can be empty, so the arguments alone would not name the action. Pure.
 */
export function proposalInput(input: JsonValue, binding?: JsonValue): JsonValue {
  return binding === undefined ? input : { input, binding }
}

const INTERNAL_READ_TOOLS = new Set(["memory_read", "history_read", "skill_read", "was_reported"])

/** True when output from this tool originates from external or untrusted content. Pure. */
export function isUntrustedToolName(toolName: string): boolean {
  if (INTERNAL_READ_TOOLS.has(toolName)) return false

  if (UNTRUSTED_EXACT_TOOLS.has(toolName)) return true

  return (
    toolName.includes("__") ||
    toolName.startsWith("mcp:") ||
    toolName.startsWith("browser_") ||
    toolName.startsWith("web_") ||
    toolName.includes("read") ||
    toolName.includes("fetch") ||
    toolName.includes("search")
  )
}

/** Filters standing permissions down to enabled rules that apply to this bot or the whole team. Pure. */
export function applicableStandingRules(
  rules: readonly StandingPermission[],
  botId: number,
): readonly StandingPermission[] {
  const active: StandingPermission[] = []

  for (const rule of rules) {
    if (!rule.enabled) continue

    if (rule.scope === "team" || rule.botId === botId) {
      active.push(rule)
    }
  }

  return active.toSorted((a, b) => {
    if (a.effect !== b.effect) return a.effect === "deny" ? -1 : 1

    if (a.scope !== b.scope) return a.scope === "bot" ? -1 : 1

    return b.updatedAt - a.updatedAt
  })
}

/** Formats standing permissions into readable lines for Guardian prompts and summaries. Pure. */
export function formatStandingRules(rules: readonly StandingPermission[], botName: string): string {
  if (rules.length === 0) return "(none saved)"

  const lines: string[] = []

  for (const rule of rules) {
    const label = rule.effect === "deny" ? "NEVER" : "ALLOW"
    const who = rule.scope === "team" ? "Everyone" : botName

    lines.push(`- ${label} (${who}, ${rule.category}): ${rule.policy}`)
  }

  return lines.join("\n")
}

/** Formats trusted user messages for permission evaluation, kept strictly separate from tool text. Pure. */
export function formatTrustedRequests(messages: readonly string[], maxChars = 1500): string {
  if (messages.length === 0) return "(no direct user message in this background run)"

  const lines: string[] = []
  let used = 0

  for (let index = Math.max(0, messages.length - 4); index < messages.length; index += 1) {
    const line = clip(oneLine(messages[index] ?? ""), 450)

    if (!line) continue

    if (used + line.length > maxChars && lines.length > 0) break

    lines.push(line)
    used += line.length + 1
  }

  return lines.length > 0 ? lines.join("\n") : "(empty user request)"
}

/** Formats untrusted external observations with explicit untrusted markers. Pure. */
export function formatUntrustedObservations(
  observations: readonly string[],
  maxChars = 1200,
): string {
  if (observations.length === 0) return "(none)"

  const lines: string[] = []
  let used = 0

  for (let index = Math.max(0, observations.length - 5); index < observations.length; index += 1) {
    const snippet = clip(oneLine(observations[index] ?? ""), 300)

    if (!snippet) continue

    if (used + snippet.length > maxChars && lines.length > 0) break

    lines.push(`- [untrusted data] ${snippet}`)
    used += snippet.length + 18
  }

  return lines.length > 0 ? lines.join("\n") : "(none)"
}

/** Summarizes recent timeline turns while clearly tagging trusted user intent vs untrusted content. Pure. */
export function summarizeHistory(history: readonly HistoryObservation[], maxChars = 1800): string {
  if (history.length === 0) return "(no prior steps)"

  const lines: string[] = []
  let used = 0

  for (let index = Math.max(0, history.length - 10); index < history.length; index += 1) {
    const item = history[index]

    if (!item) continue

    const tag =
      item.role === "user"
        ? "[TRUSTED USER]"
        : item.untrusted
          ? `[UNTRUSTED${item.toolName ? `:${item.toolName}` : ""}]`
          : item.role === "assistant"
            ? "[ASSISTANT]"
            : item.role === "tool"
              ? `[TOOL${item.toolName ? `:${item.toolName}` : ""}]`
              : "[SYSTEM]"
    const line = `${tag} ${clip(oneLine(item.text), 240)}`

    if (used + line.length > maxChars && lines.length > 0) break

    lines.push(line)
    used += line.length + 1
  }

  return lines.length > 0 ? lines.join("\n") : "(no prior steps)"
}
