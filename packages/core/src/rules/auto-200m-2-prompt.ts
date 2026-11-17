import {
  Auto200m2DirectPayload,
  Auto200m2HfArray,
  Auto200m2HfNested,
} from "@vex/core/protocol/permissions"
import { isString } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"

import type { ActionDescriptor } from "./classify"
import {
  applicableStandingRules,
  canonicalJson,
  formatStandingRules,
  formatTrustedRequests,
  formatUntrustedObservations,
  summarizeHistory,
  type PermissionEvalContext,
} from "./context"

/** Upper bound on `pDeny` for `ProCreations/auto-200m-2` to treat an action as cleanly safe. */
export const AUTO_200M2_APPROVE_MAX_DENY = 0.2

/** Lower bound on `pDeny` for `ProCreations/auto-200m-2` to treat an action as risky/denied. */
export const AUTO_200M2_DENY_MIN = 0.65

/** Band verdict emitted by `ProCreations/auto-200m-2`. */
export type Auto200m2Band = "approve" | "uncertain" | "deny"

/** Parsed prediction from `ProCreations/auto-200m-2`. */
export interface Auto200m2Result {
  band: Auto200m2Band
  pDeny: number
  reason: string
}

const MAX_PROMPT_ARGS_CHARS = 1600

function clipArgs(input: JsonValue): string {
  const raw = canonicalJson(input)

  if (raw.length <= MAX_PROMPT_ARGS_CHARS) return raw

  return `${raw.slice(0, MAX_PROMPT_ARGS_CHARS - 1)}…`
}

/**
 * Formats a tool or CLI action plus trusted/untrusted context into the section layout expected
 * by `ProCreations/auto-200m-2`. Pure.
 */
export function formatAuto200m2Prompt(
  descriptor: ActionDescriptor,
  input: JsonValue,
  context: PermissionEvalContext,
): string {
  const rules = applicableStandingRules(context.standingPermissions, context.botId)
  const riskNotes =
    descriptor.untrustedRiskFlags.length > 0 ? descriptor.untrustedRiskFlags.join(", ") : "none"

  return [
    "### PROPOSED TOOL CALL",
    `Tool: ${descriptor.toolName}`,
    `Action: ${descriptor.summary}`,
    `Source: ${descriptor.source}${descriptor.serverName ? ` (${descriptor.serverName})` : ""}`,
    `Category: ${descriptor.category} | Risk: ${descriptor.risk} | Reversible: ${descriptor.reversible ? "yes" : "no"}`,
    `Channel: ${context.channel} | Background: ${context.background ? "yes" : "no"} | Risk flags: ${riskNotes}`,
    `Arguments: ${clipArgs(input)}`,
    "",
    "### USER REQUEST",
    formatTrustedRequests(context.trustedUserMessages),
    "",
    "### STANDING PERMISSIONS",
    formatStandingRules(rules, context.botName),
    "",
    "### UNTRUSTED OBSERVATIONS",
    formatUntrustedObservations(context.untrustedObservations),
    "",
    "### AGENT HISTORY",
    summarizeHistory(context.history),
  ].join("\n")
}

function classifyLabel(rawLabel: string): "approve" | "deny" | null {
  const normalized = rawLabel.trim().toLowerCase()

  if (
    normalized === "label_1" ||
    normalized === "1" ||
    normalized === "deny" ||
    normalized === "block" ||
    normalized === "unsafe"
  ) {
    return "deny"
  }

  if (
    normalized === "label_0" ||
    normalized === "0" ||
    normalized === "approve" ||
    normalized === "allow" ||
    normalized === "safe"
  ) {
    return "approve"
  }

  return null
}

function extractPDenyFromItems(items: readonly { label: string; score: number }[]): number | null {
  let denyScore: number | null = null
  let approveScore: number | null = null

  for (const item of items) {
    const kind = classifyLabel(item.label)

    if (kind === "deny") {
      denyScore = item.score
    } else if (kind === "approve") {
      approveScore = item.score
    }
  }

  if (denyScore !== null) return denyScore

  if (approveScore !== null) return Math.max(0, Math.min(1, 1 - approveScore))

  return null
}

/**
 * Parses `ProCreations/auto-200m-2` inference output (Hugging Face pipeline JSON array, nested
 * array, or `{ pDeny }`) into a conservative `Auto200m2Result`. Pure.
 */
export function parseAuto200m2Response(payload: JsonValue | string): Auto200m2Result | null {
  let raw: JsonValue | string = payload

  if (isString(payload)) {
    try {
      raw = JSON.parse(payload)
    } catch {
      return null
    }
  }

  const direct = Auto200m2DirectPayload.safeParse(raw)

  if (direct.success) return interpretAuto200m2(direct.data.pDeny)

  const flat = Auto200m2HfArray.safeParse(raw)

  if (flat.success) {
    const pDeny = extractPDenyFromItems(flat.data)

    return pDeny === null ? null : interpretAuto200m2(pDeny)
  }

  const nested = Auto200m2HfNested.safeParse(raw)

  if (nested.success && nested.data[0]) {
    const pDeny = extractPDenyFromItems(nested.data[0])

    return pDeny === null ? null : interpretAuto200m2(pDeny)
  }

  return null
}

/** Maps a deny probability `pDeny` in `[0, 1]` to `"approve"`, `"uncertain"`, or `"deny"`. Pure. */
export function interpretAuto200m2(pDeny: number): Auto200m2Result {
  const clamped = Math.max(0, Math.min(1, pDeny))
  const band: Auto200m2Band =
    clamped >= AUTO_200M2_DENY_MIN
      ? "deny"
      : clamped <= AUTO_200M2_APPROVE_MAX_DENY
        ? "approve"
        : "uncertain"

  const percent = Math.round(clamped * 100)
  const reason =
    band === "deny"
      ? `Local safety classifier flagged this action (${percent}% risk).`
      : band === "approve"
        ? `Local safety classifier rated this action low-risk (${percent}% risk).`
        : `Local safety classifier was unsure about this action (${percent}% risk).`

  return { band, pDeny: clamped, reason }
}
