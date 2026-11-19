import { isArray, isNull, isObject, isString } from "@vex/core/utils/guards"
import { z } from "zod"

import { BotId } from "../bots/schema"
import { ThreadId, TurnId } from "../chat/ids"

/**
 * Standing permissions, proposal-bound pending consents, and permission audits. Used across
 * desktop, mobile, web, and messaging channels.
 */

/** Team-wide permissions apply to every bot unless a rule names one specific bot. */
export const PermissionScope = z.enum(["team", "bot"])

export type PermissionScope = z.infer<typeof PermissionScope>

/** Whether a standing rule authorizes an action or forbids it without asking. */
export const PermissionEffect = z.enum(["allow", "deny"])

export type PermissionEffect = z.infer<typeof PermissionEffect>

/** Where a standing permission came from: a chat message or Settings. */
export const StandingPermissionSource = z.enum(["conversation", "settings"])

export type StandingPermissionSource = z.infer<typeof StandingPermissionSource>

/** Plain-language categories for every tool call or CLI action. */
export const ActionCategory = z.enum([
  "read_only",
  "local_work",
  "external_communication",
  "financial_or_commitment",
  "destructive_or_irreversible",
  "publishing_or_sharing",
  "system_or_credentials",
  "browser_interaction",
  "general",
])

export type ActionCategory = z.infer<typeof ActionCategory>

/** Risk level assigned before any reviewer evaluates context. */
export const ActionRisk = z.enum(["safe", "moderate", "high", "critical"])

export type ActionRisk = z.infer<typeof ActionRisk>

/** Outcome of evaluating one tool or CLI action. */
export const PermissionVerdict = z.enum(["allow", "ask", "deny_with_alternative", "hard_block"])

export type PermissionVerdict = z.infer<typeof PermissionVerdict>

/** One saved standing permission in plain English, owned by the user's UserHub. */
export const StandingPermission = z.object({
  id: z.string(),
  scope: PermissionScope,
  botId: BotId.nullable(),
  effect: PermissionEffect,
  policy: z.string().trim().min(2).max(400),
  category: ActionCategory,
  /** Optional tool-name glob (`*` wildcard) the rule is limited to. */
  toolPattern: z.string().trim().max(120).nullable().optional(),
  /** Optional glob matched against string arguments (recipient, domain, path, URL). */
  targetGlob: z.string().trim().max(200).nullable().optional(),
  source: StandingPermissionSource,
  enabled: z.boolean(),
  /**
   * Whether the words were bound to a tool, a target or a category when the rule was saved. A row
   * without it was written before binding existed: the reviewers read its prose, and the matcher
   * stages ignore it, so it neither allows nor blocks on its own.
   */
  bound: z.boolean().optional(),
  createdAt: z.int().nonnegative(),
  updatedAt: z.int().nonnegative(),
})

export type StandingPermission = z.infer<typeof StandingPermission>

/**
 * A matcher is not something a caller may hand the gate: the words bind the rule, and a pattern
 * from outside them is the wildcard this exists to prevent. `null` is accepted so a client written
 * before this rule is not broken; any value is refused with this sentence.
 */
const MATCHER_IS_REFUSED =
  "A rule is bound to the action its words name, so it takes no tool pattern or target. Remove it and save the words."

/** Refuses a matcher a caller tried to supply, in the person's words. */
function noSuppliedMatcher(input: {
  toolPattern?: string | null | undefined
  targetGlob?: string | null | undefined
}) {
  return !input.toolPattern && !input.targetGlob ? null : MATCHER_IS_REFUSED
}

/**
 * Creates a standing permission (team-wide by default, or scoped to one bot). The category and the
 * matcher are not inputs: both come from the words, so a rule is always bound to what it names.
 */
export const AddStandingPermissionInput = z
  .object({
    scope: PermissionScope.default("team"),
    botId: BotId.nullable().default(null),
    effect: PermissionEffect,
    policy: z.string().trim().min(2).max(400),
    toolPattern: z.string().trim().max(120).nullable().optional(),
    targetGlob: z.string().trim().max(200).nullable().optional(),
    source: StandingPermissionSource.default("settings"),
  })
  .refine((input) => noSuppliedMatcher(input) === null, { message: MATCHER_IS_REFUSED })
  .refine((input) => (input.scope === "team" ? input.botId === null : input.botId !== null), {
    message: "A bot-scoped rule needs a botId, and a team rule cannot target a single bot",
  })

export type AddStandingPermissionInput = z.input<typeof AddStandingPermissionInput>

/**
 * Updates an existing standing permission's enabled state, wording, or effect. The matcher is not
 * an input: turning a rule off must not lose what it was bound to, and reworded words are bound
 * again on their own.
 */
export const UpdateStandingPermissionInput = z
  .object({
    id: z.string().min(1),
    enabled: z.boolean().optional(),
    policy: z.string().trim().min(2).max(400).optional(),
    effect: PermissionEffect.optional(),
    toolPattern: z.string().trim().max(120).nullable().optional(),
    targetGlob: z.string().trim().max(200).nullable().optional(),
  })
  .refine((input) => noSuppliedMatcher(input) === null, { message: MATCHER_IS_REFUSED })

export type UpdateStandingPermissionInput = z.infer<typeof UpdateStandingPermissionInput>

/** Removes a standing permission permanently. */
export const DeleteStandingPermissionInput = z.object({
  id: z.string().min(1),
})

export type DeleteStandingPermissionInput = z.infer<typeof DeleteStandingPermissionInput>

/** Lifecycle of a proposal-bound conversational consent waiting on the user's reply. */
export const PendingConsentStatus = z.enum([
  "pending",
  "approved",
  "consumed",
  "rejected",
  "expired",
])

export type PendingConsentStatus = z.infer<typeof PendingConsentStatus>

/** One proposed action waiting for conversational confirmation, bound to its exact argument hash. */
export const PendingConsent = z.object({
  id: z.string(),
  threadId: ThreadId,
  turnId: TurnId,
  toolName: z.string(),
  actionClass: z.string(),
  category: ActionCategory,
  summary: z.string(),
  detail: z.string(),
  argsHash: z.string(),
  status: PendingConsentStatus,
  createdAt: z.int().nonnegative(),
  expiresAt: z.int().nonnegative(),
  settledAt: z.int().nonnegative().nullable(),
  /** The assistant message that displayed this ask; null until one shows it. */
  displayedSeq: z.int().positive().nullable(),
})

export type PendingConsent = z.infer<typeof PendingConsent>

/** Which reviewer(s) produced a permission decision. */
export const PermissionReviewer = z.enum([
  "invariant",
  "consent",
  "standing-rule",
  "auto-200m-2",
  "jev",
  "workers-ai",
  "composite",
  "desk",
  "legacy-rule",
  "policy-unavailable",
  "fail-closed",
])

export type PermissionReviewer = z.infer<typeof PermissionReviewer>

/**
 * Why an action was allowed, in terms the server can check on its own. A model verdict is not a
 * basis: it may veto or ask, but an allow has to name a rule, an owner-set class mode, a claimed
 * consent, or the owner's own instruction.
 */
export const PermissionBasis = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("standing-rule"), ruleId: z.string(), policy: z.string() }),
  z.object({ kind: z.literal("action-class"), actionClass: z.string() }),
  z.object({ kind: z.literal("consent"), consentId: z.string() }),
  z.object({
    kind: z.literal("owner-instruction"),
    instructionHash: z.string(),
    excerpt: z.string(),
  }),
  z.object({ kind: z.literal("classifier"), reason: z.string() }),
])

export type PermissionBasis = z.infer<typeof PermissionBasis>

/** Plain-English audit record of a permission decision made for a bot action. */
export const PermissionAudit = z.object({
  id: z.string(),
  threadId: ThreadId,
  turnId: TurnId,
  toolName: z.string(),
  category: ActionCategory,
  summary: z.string(),
  verdict: PermissionVerdict,
  reason: z.string(),
  reviewer: PermissionReviewer,
  /** What allowed it, when the verdict was an allow. Null for an ask, a deny or a block. */
  basis: PermissionBasis.nullable(),
  createdAt: z.int().nonnegative(),
})

export type PermissionAudit = z.infer<typeof PermissionAudit>

/** Query recent permission audits for a bot (optionally filtered to one chat). */
export const ListPermissionAuditsInput = z.object({
  threadId: ThreadId.optional(),
  limit: z.int().min(1).max(100).default(30),
})

export type ListPermissionAuditsInput = z.input<typeof ListPermissionAuditsInput>

/** Broadcast on the UserHub socket when standing permissions change. */
export const PermissionsChangedMessage = z.object({
  type: z.literal("permissions-changed"),
})

export type PermissionsChangedMessage = z.infer<typeof PermissionsChangedMessage>

/** Structured assessment produced by a Cloud Guardian reviewer (Workers AI or Jev). */
export const GuardianJudgment = z.object({
  userAskedForThis: z.boolean(),
  untrustedOrigin: z.boolean(),
  matchesStandingAllow: z.boolean(),
  violatesStandingDeny: z.boolean(),
  highConsequence: z.boolean(),
  reason: z.string().trim().min(1).max(300),
  alternative: z.string().trim().max(300).optional(),
})

export type GuardianJudgment = z.infer<typeof GuardianJudgment>

/** Extracted intent when a user replies conversationally to a pending consent or sets a standing rule. */
export const StandingRuleDraft = z.object({
  action: z.enum(["grant", "revoke"]),
  effect: PermissionEffect,
  scope: PermissionScope,
  botName: z.string().trim().max(80).nullable(),
  policy: z.string().trim().min(2).max(400),
  category: ActionCategory,
})

export type StandingRuleDraft = z.infer<typeof StandingRuleDraft>

/**
 * A standing allow the classifier read out of a reply, waiting for the owner to accept it. A model
 * may propose a rule; only the owner's acceptance creates one, so this row carries the proposal
 * rather than a saved rule.
 */
export const PendingRuleProposal = z.object({
  id: z.string(),
  threadId: ThreadId,
  turnId: TurnId,
  botId: z.int().positive(),
  draft: StandingRuleDraft,
  createdAt: z.int().nonnegative(),
  expiresAt: z.int().nonnegative(),
  status: z.enum(["pending", "accepted", "declined", "expired"]),
  /** The assistant message that displayed this proposal; null until one shows it. */
  displayedSeq: z.int().positive().nullable(),
})

export type PendingRuleProposal = z.infer<typeof PendingRuleProposal>

/** Parsed result of evaluating one user message against open pending consents and standing rules. */
export const ConversationalResolution = z.object({
  pendingAction: z.enum(["approve", "reject", "modify", "none"]),
  standingRule: StandingRuleDraft.nullable(),
  confidence: z.number().min(0).max(1),
})

export type ConversationalResolution = z.infer<typeof ConversationalResolution>

/** Possible response payloads returned by an `auto-200m-2` inference server. */
export const Auto200m2ScoreItem = z.object({
  label: z.string(),
  score: z.number().min(0).max(1),
})

export const Auto200m2DirectPayload = z.object({
  pDeny: z.number().min(0).max(1),
  model: z.string().optional(),
})

export const Auto200m2HfArray = z.array(Auto200m2ScoreItem)

export const Auto200m2HfNested = z.array(Auto200m2HfArray)

/** Infers a plain-language action category from a standing permission sentence. */
export function inferActionCategory(text: string): ActionCategory {
  const lower = text.toLowerCase()

  if (
    /\b(buy|buying|purchase|purchasing|pay|paying|payment|order|ordering|spend|spending|charge|charging|checkout|subscribe|money|funds|transfer|invoice)\b/.test(
      lower,
    )
  ) {
    return "financial_or_commitment"
  }

  if (
    /\b(delete|deleting|removal|remove|removing|trash|erase|erasing|purge|purging|wipe|wiping|drop|dropping)\b/.test(
      lower,
    )
  ) {
    return "destructive_or_irreversible"
  }

  if (/\b(email|mail|slack|whatsapp|telegram|imessage|message|reply|send|dm)\b/.test(lower)) {
    return "external_communication"
  }

  if (/\b(publish|deploy|post|tweet|share|release|upload)\b/.test(lower)) {
    return "publishing_or_sharing"
  }

  if (/\b(file|folder|edit|write|create|note|document)\b/.test(lower)) {
    return "local_work"
  }

  if (/\b(browser|website|site|login|form)\b/.test(lower)) {
    return "browser_interaction"
  }

  if (/\b(command|terminal|shell|password|token|secret)\b/.test(lower)) {
    return "system_or_credentials"
  }

  return "general"
}

/** Glob (`*` any run, `?` one character) to a case-insensitive regular expression. Pure. */
export function globToRegExp(glob: string): RegExp {
  const escaped = glob.replaceAll(/[.+^${}()|[\]\\]/gu, "\\$&")

  return new RegExp(`^${escaped.replaceAll("*", ".*").replaceAll("?", ".")}$`, "iu")
}

/** Targets a rule may name: every string argument, clipped, at most 40. Pure. */
/**
 * The fields a rule may be about, per kind of action. A rule naming a recipient or a repo is
 * matched against the recipient or the repo, never against any string that happens to appear in
 * the call: a body that mentions alice is not a call to alice.
 */
const TARGET_FIELDS: Partial<Record<ActionCategory, readonly string[]>> = {
  external_communication: [
    "to",
    "cc",
    "bcc",
    "recipient",
    "recipients",
    "email",
    "emails",
    "channel",
    // Composio's toolkits spell the same destination their own way: Gmail sends to
    // `recipient_email` (with `extra_recipients` for the rest of a To line), Telegram to `chat_id`.
    "recipient_email",
    "extra_recipients",
    "chat_id",
  ],
  publishing_or_sharing: [
    "url",
    "urls",
    "channel",
    "repo",
    "repository",
    "path",
    "paths",
    "file",
    "files",
  ],
  local_work: ["path", "paths", "file", "files", "repo", "repository", "url", "urls"],
  financial_or_commitment: ["to", "recipient", "recipients", "url", "account", "payee"],
  destructive_or_irreversible: ["path", "paths", "file", "files", "repo", "repository", "command"],
  browser_interaction: ["url", "urls", "origin", "site"],
  system_or_credentials: ["path", "paths", "file", "files", "key", "name", "url", "urls"],
  read_only: ["path", "paths", "file", "files", "repo", "repository", "url", "urls", "query"],
}

const ALL_TARGET_FIELDS = [...new Set(Object.values(TARGET_FIELDS).flat())]

/** One destination per entry, so a comma list is covered for every address it names. */
function destinations(value: string): string[] {
  return value
    .split(/[,;]+/u)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function authoritativeTargets(category: ActionCategory, input: unknown): string[] {
  const fields = TARGET_FIELDS[category] ?? ALL_TARGET_FIELDS
  const values = isObject(input) ? fields.flatMap((field) => stringTargets(input[field])) : []

  return values.flatMap(destinations)
}

/** The segments of a path or URL, with a home prefix dropped so both spellings of home agree. */
function targetSegments(value: string): string[] {
  const segments = value
    .toLowerCase()
    .split(/[\\/]+/u)
    .filter(Boolean)

  return segments[0] === "~" || segments[0] === "$home" ? segments.slice(1) : segments
}

/** A glob's whole segments lined up at `start` of the value's, so a partial segment never matches. */
function alignsAt(glob: readonly string[], value: readonly string[], start: number): boolean {
  if (start + glob.length > value.length) return false

  return glob.every((segment, offset) => segment === value[start + offset])
}

/**
 * Whether a rule that names a path or a URL also names this value: the same location, or a folder
 * the value sits in. A path lines up under any root, so `~/skills/drafts` covers the same drafts
 * folder whatever its absolute path is; a URL keeps its scheme and host, so only one origin counts.
 */
function locationMatches(glob: string, value: string): boolean {
  if (!glob.includes("/")) return false

  const globIsUrl = glob.includes("://")

  // A path never answers for an address, and a URL never answers for a file on disk.
  if (globIsUrl !== value.includes("://")) return false

  const globSegments = targetSegments(glob)
  const valueSegments = targetSegments(value)

  if (globIsUrl) return alignsAt(globSegments, valueSegments, 0)

  for (let start = 0; start <= valueSegments.length - globSegments.length; start += 1) {
    if (alignsAt(globSegments, valueSegments, start)) return true
  }

  return false
}

/** Whether a rule naming a file name covers a path that ends in it, at any root. */
function basenameMatches(glob: string, value: string): boolean {
  if (!glob.includes(".") || glob.includes("/") || glob.includes("@")) return false

  if (!value.includes("/") || value.includes("://") || value.includes("@")) return false

  return targetSegments(value).at(-1) === glob
}

/**
 * One target value against the rule's glob. An address is anchored, so "alice@example.com" never
 * matches "mallory@example.com" by substring; a path or a URL is a location, so it covers what is
 * inside it. A comma or space list is split, and a rule naming a domain also covers the addresses
 * on it.
 */
function targetMatches(glob: string, value: string): boolean {
  const pattern = globToRegExp(glob)
  const address = /<([^>]+)>/u.exec(value)?.[1]?.trim()

  if (pattern.test(value)) return true

  if (address && pattern.test(address)) return true

  if (!glob.includes("@") && pattern.test((address ?? value).split("@").at(-1) ?? "")) return true

  return locationMatches(glob, address ?? value) || basenameMatches(glob, address ?? value)
}

function stringTargets(value: unknown, depth = 0): string[] {
  if (depth > 3 || isNull(value)) return []

  if (isString(value)) return [value.toLowerCase()]

  if (isArray(value)) return value.flatMap((entry) => stringTargets(entry, depth + 1))

  if (isObject(value)) {
    return Object.values(value).flatMap((entry) => stringTargets(entry, depth + 1))
  }

  return []
}

/**
 * Structured rule compiled from plain English at write time, so a Never rule can match without
 * any model call. `category` and at least one pattern decide whether it may match deterministically.
 */
export interface CompiledStandingRule {
  category: ActionCategory
  toolPattern: string | null
  /** The first target the words name, and the one a saved rule carries. */
  targetGlob: string | null
  /**
   * Every target the words name. A rule is saved with one target, so a rule naming several is
   * refused rather than silently narrowed to whichever one comes first.
   */
  targets: readonly string[]
}

const EMAIL_IN_TEXT = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu
const URL_IN_TEXT = /https?:\/\/[^\s]+/giu
const PATH_IN_TEXT = /~(?:\/[\w.-]+)+|\/[\w.-]+(?:\/[\w.-]+)+/gu
const DOMAIN_IN_TEXT = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/giu
const HOME_PREFIX = /^(?:~|\$home)(?=\/)/u
const TRAILING_PUNCTUATION = /[.,;:!?]+$/u

function matchesOf(text: string, pattern: RegExp): string[] {
  return [...text.matchAll(pattern)].map((match) => match[0])
}

/**
 * Every target the words name, read from the first kind of target they mention: a rule that names
 * addresses is about those addresses, not also about the domain inside them. Each is lowered, has
 * its home prefix dropped so both spellings of a path agree, and loses the sentence's punctuation.
 */
function namedTargets(policy: string): string[] {
  const named =
    [EMAIL_IN_TEXT, URL_IN_TEXT, PATH_IN_TEXT, DOMAIN_IN_TEXT]
      .map((pattern) => matchesOf(policy, pattern))
      .find((targets) => targets.length > 0) ?? []
  const unique = new Set<string>()

  for (const target of named) {
    const normalized = target
      .toLowerCase()
      .replace(HOME_PREFIX, "")
      .replace(TRAILING_PUNCTUATION, "")

    if (normalized) unique.add(normalized)
  }

  return [...unique]
}

/** Compiles a plain-English policy into matchable structure. Conservative: no structure, no match. */
export function compileStandingRule(policy: string): CompiledStandingRule {
  const targets = namedTargets(policy)

  return {
    category: inferActionCategory(policy),
    toolPattern: null,
    targetGlob: targets[0] ?? null,
    targets,
  }
}

/** Whether a text fragment occurs in a target, with `*` wildcards, ignoring case. Pure. */
export function globMatchesText(glob: string, text: string): boolean {
  return globToRegExp(`*${glob}*`).test(text)
}

/**
 * Whether a structured rule covers this action. `general` matches any category. Pure.
 *
 * A rule bound to a tool is decided by that tool alone: its stored category came from its words,
 * and some tools take their category from their arguments, so reading the category here would let
 * a Never about a tool miss the same tool used for something else.
 */
export function standingRuleCovers(
  rule: {
    category: ActionCategory
    toolPattern?: string | null | undefined
    targetGlob?: string | null | undefined
    bound?: boolean | undefined
  },
  toolName: string,
  input: unknown,
  category: ActionCategory,
  mode: "allow" | "deny",
): boolean {
  if (rule.toolPattern) {
    if (!globToRegExp(rule.toolPattern).test(toolName)) return false
  } else if (rule.category !== "general" && rule.category !== category) {
    return false
  }

  if (rule.targetGlob) {
    const targets = authoritativeTargets(rule.category, input)
    const covers = (target: string) => targetMatches(rule.targetGlob ?? "", target)

    // An allow has to cover every destination the call reaches, so a rule saved for one recipient
    // never carries a call that also addresses someone else. A deny fires on any of them.
    if (targets.length === 0) return false

    if (mode === "allow" ? !targets.every(covers) : !targets.some(covers)) return false
  }

  if (rule.toolPattern || rule.targetGlob) return true

  // A rule with no matcher is a Never bound to its category at save time, and the worst case is
  // that it blocks more than the person meant, which only takes permission away. A row written
  // before binding existed matches nothing here: it is prose the reviewers read.
  return mode === "deny" && rule.category !== "general" && rule.bound === true
}
