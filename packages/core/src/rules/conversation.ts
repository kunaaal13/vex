import type {
  ConversationalResolution,
  PendingConsent,
  StandingPermission,
  StandingRuleDraft,
} from "@vex/core/protocol/permissions"
import { inferActionCategory } from "@vex/core/rules/standing-match"

import { buildConversationalPrompt, parseConversationalResponse } from "./guardian-prompts"

const SIMPLE_APPROVE_PHRASES = new Set([
  "yes",
  "yeah",
  "yep",
  "yup",
  "yea",
  "ok",
  "okay",
  "sure",
  "go ahead",
  "do it",
  "send it",
  "go for it",
  "approve",
  "approved",
  "confirm",
  "confirmed",
  "looks good",
  "lgtm",
  "proceed",
  "sounds good",
  "yes please",
  "please do",
])

const SIMPLE_REJECT_PHRASES = new Set([
  "no",
  "nope",
  "nah",
  "cancel",
  "stop",
  "dont",
  "don't",
  "do not",
  "never mind",
  "nevermind",
  "abort",
  "skip",
  "hold on",
  "wait",
  "reject",
  "decline",
])

const COMPOUND_APPROVE_PATTERN =
  /^(?:yes|yeah|yep|yup|yea|ok|okay|sure|please)(?:,|\s)+?(?:go ahead|do it|send it|go for it|proceed|approve|confirm|looks good|sounds good|yes|please)$/

const COMPOUND_REJECT_PATTERN =
  /^(?:no|nope|nah)(?:,|\s)+?(?:cancel|stop|don't|dont|do not|never mind|nevermind|abort|skip|thanks|thank you|wait|hold on)$/

const STANDING_PHRASE_HINT =
  /\b(always|never|from now on|in the future|every time|anytime|whenever|without asking|on my behalf|don't ask|do not ask|stop asking|stop letting|stop automatically|no longer allow)\b/i

function isSimpleApprove(normalized: string): boolean {
  if (SIMPLE_APPROVE_PHRASES.has(normalized)) return true

  return COMPOUND_APPROVE_PATTERN.test(normalized)
}

function isSimpleReject(normalized: string): boolean {
  if (SIMPLE_REJECT_PHRASES.has(normalized)) return true

  return COMPOUND_REJECT_PATTERN.test(normalized)
}

function normalizePhrase(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[.!?,;:]+$/g, "")
    .replace(/\s+/g, " ")
}

function detectNamedBot(text: string, availableBotNames: readonly string[]): string | null {
  const lower = text.toLowerCase()

  for (const name of availableBotNames) {
    const trimmed = name.trim()

    if (!trimmed) continue

    const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

    if (new RegExp(`\\b${escaped.toLowerCase()}\\b`).test(lower)) {
      return trimmed
    }
  }

  return null
}

function isRoutineWorkSchedule(text: string): boolean {
  const lower = text.toLowerCase()

  return /\b(every\s+(morning|evening|night|day|monday|tuesday|wednesday|thursday|friday|saturday|sunday|week|hour)|daily|weekly|at\s+\d)\b/.test(
    lower,
  )
}

/** Exactly the words that accept or decline something the assistant just asked about. */
const BARE_APPROVE = new Set([
  "yes",
  "yeah",
  "yep",
  "ok",
  "okay",
  "sure",
  "go ahead",
  "go ahead then",
  "do it",
  "send it",
  "confirm",
  "confirmed",
  "approve",
  "approved",
  "yes please",
])

const BARE_REJECT = new Set([
  "no",
  "nope",
  "cancel",
  "stop",
  "don't",
  "do not",
  "not now",
  "no thanks",
  "decline",
  "reject",
])

/**
 * A reply that commits something. Only a bare yes or no counts, read without any model: a
 * classifier may propose a rule, and may not decide that the owner approved one.
 */
export function readBareConfirmation(text: string): "approve" | "reject" | "none" {
  const normalized = text
    .trim()
    .toLowerCase()
    .replaceAll(/[.!\s]+/gu, " ")
    .trim()

  if (BARE_APPROVE.has(normalized)) return "approve"

  if (BARE_REJECT.has(normalized)) return "reject"

  return "none"
}

/**
 * Which waiting row a reply is about, if any. A bare yes or no is about the row the assistant's
 * previous message asked about, so a reply can never accept something it was not asked about, and
 * nothing here reads a model's opinion of the reply.
 */
export function replyTarget<
  C extends { turnId: number; displayedSeq: number | null },
  P extends { turnId: number; displayedSeq: number | null },
>(input: {
  reply: "approve" | "reject" | "none"
  /** The assistant message the person is looking at: the one a reply can be about. */
  shown: { turnId: number; seq: number } | undefined
  consents: readonly C[]
  proposals: readonly P[]
}): { consent?: C | undefined; proposal?: P | undefined } {
  if (input.reply === "none" || input.shown === undefined) return {}

  // A reply settles the request whose recorded display names this message, and nothing else. A
  // row already displayed by an earlier message stays put: the person is not looking at it.
  const shown = input.shown
  // An unstamped row has not been shown to anyone yet, so it is not what a reply answers.
  const here = (row: { turnId: number; displayedSeq: number | null }) =>
    row.turnId === shown.turnId && row.displayedSeq === shown.seq

  const consents = input.consents.filter(here)
  const proposals = input.proposals.filter(here)

  // Two candidates for one message (two consents, or a consent and a rule proposal) leave the
  // reply ambiguous, so nothing is committed and the caller asks which one is meant.
  if (consents.length + proposals.length !== 1) return {}

  if (consents.length === 1) return { consent: consents[0] }

  return { proposal: proposals[0] }
}

/** Deterministic fallback for clear short replies and explicit rule sentences. */
export function deterministicResolveConversation(opts: {
  userMessage: string
  botName: string
  availableBotNames: readonly string[]
  pendingConsents: readonly PendingConsent[]
  pendingRulePolicy?: string | undefined
}): ConversationalResolution {
  const normalized = normalizePhrase(opts.userMessage)
  const hasStandingHint = STANDING_PHRASE_HINT.test(opts.userMessage)

  let pendingAction: ConversationalResolution["pendingAction"] = "none"
  const waiting = opts.pendingConsents.length > 0 || Boolean(opts.pendingRulePolicy)

  // A bare yes or no is read against the one thing that is waiting. A mixed reply ("yes, but do
  // not send it without asking") is not an approval, so it goes to the classifier with its words.
  if (waiting) {
    if (isSimpleApprove(normalized)) {
      pendingAction = "approve"
    } else if (isSimpleReject(normalized)) {
      pendingAction = "reject"
    } else if (
      /\b(instead|actually|change|make it|different|not\s+\w+)\b/i.test(opts.userMessage)
    ) {
      pendingAction = "modify"
    }
  }

  let standingRule: StandingRuleDraft | null = null

  if (hasStandingHint && !isRoutineWorkSchedule(opts.userMessage)) {
    const lower = opts.userMessage.toLowerCase()
    const botName = detectNamedBot(opts.userMessage, opts.availableBotNames)
    const scope = botName ? "bot" : "team"
    const isRevoke =
      /\b(stop allowing|stop letting|revoke|stop automatically|no longer allow)\b/.test(lower)
    const isDeny = /\b(never|do not|don't ever|forbid)\b/.test(lower)
    const isAllow = /\b(always|anytime|without asking|on my behalf|don't ask|do not ask)\b/.test(
      lower,
    )

    if (isRevoke) {
      standingRule = {
        action: "revoke",
        effect: "allow",
        scope,
        botName,
        policy: opts.userMessage.trim().slice(0, 380),
        category: inferActionCategory(opts.userMessage),
      }
    } else if (isDeny) {
      standingRule = {
        action: "grant",
        effect: "deny",
        scope,
        botName,
        policy: opts.userMessage.trim().slice(0, 380),
        category: inferActionCategory(opts.userMessage),
      }
    } else if (isAllow) {
      standingRule = {
        action: "grant",
        effect: "allow",
        scope,
        botName,
        policy: opts.userMessage.trim().slice(0, 380),
        category: inferActionCategory(opts.userMessage),
      }
    }
  }

  return {
    pendingAction,
    standingRule,
    confidence: pendingAction !== "none" || standingRule !== null ? 0.92 : 0.4,
  }
}

/**
 * Resolves whether an incoming user message approves/rejects/modifies open proposal-bound
 * consents and/or adds/revokes a plain-English standing permission rule.
 */
export async function resolveConversationalMessage(opts: {
  userMessage: string
  botName: string
  availableBotNames: readonly string[]
  pendingConsents: readonly PendingConsent[]
  pendingRulePolicy?: string | undefined
  standingPermissions: readonly StandingPermission[]
  classifyWithModel?: (prompt: string) => Promise<string | null>
}): Promise<ConversationalResolution> {
  const fast = deterministicResolveConversation(opts)
  const needsStandingCheck = STANDING_PHRASE_HINT.test(opts.userMessage)

  if (
    !needsStandingCheck &&
    (opts.pendingConsents.length > 0 || opts.pendingRulePolicy) &&
    (fast.pendingAction === "approve" || fast.pendingAction === "reject")
  ) {
    return fast
  }

  if (!needsStandingCheck && opts.pendingConsents.length === 0 && !opts.pendingRulePolicy) {
    return { pendingAction: "none", standingRule: null, confidence: 1 }
  }

  if (opts.classifyWithModel) {
    try {
      const prompt = buildConversationalPrompt({
        userMessage: opts.userMessage,
        botName: opts.botName,
        availableBotNames: opts.availableBotNames,
        pendingConsents: opts.pendingConsents,
        pendingRulePolicy: opts.pendingRulePolicy,
        standingPermissions: opts.standingPermissions,
      })
      const raw = await opts.classifyWithModel(prompt)

      if (raw) {
        const parsed = parseConversationalResponse(raw)

        if (parsed && parsed.confidence >= 0.7) {
          const standing = parsed.standingRule

          if (standing && standing.scope === "bot" && !standing.botName) {
            return {
              ...parsed,
              standingRule: {
                ...standing,
                botName: opts.botName,
              },
            }
          }

          return parsed
        }
      }
    } catch {
      // Fall back conservatively below: never auto-approve on classifier error unless deterministic
    }
  }

  if (fast.confidence >= 0.85) return fast

  return {
    pendingAction: opts.pendingConsents.length > 0 ? "modify" : "none",
    standingRule: null,
    confidence: 0,
  }
}
