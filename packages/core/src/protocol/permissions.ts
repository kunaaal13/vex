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
export const StandingPermission = z
  .object({
    id: z.string(),
    scope: PermissionScope,
    botId: BotId.nullable(),
    effect: PermissionEffect,
    policy: z.string().trim().min(2).max(400),
    category: ActionCategory,
    /** Optional tool-name glob (`*` wildcard) the rule is limited to. */
    toolPattern: z.string().trim().max(120).nullable().optional(),
    /**
     * Every target the rule names, of the one kind it names (recipient, domain, link or path), each
     * a glob matched against the call's own arguments. A rule naming three addresses carries three.
     */
    targetGlobs: z.array(z.string().trim().min(1)).optional(),
    targetGlob: z.string().trim().nullable().optional(),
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
  .transform(({ targetGlobs, targetGlob, ...rule }) => ({
    ...rule,
    targetGlobs: targetGlobs ?? legacyStandingTargets(rule.policy, rule.effect, targetGlob),
  }))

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
  targetGlobs?: readonly string[] | null | undefined
}) {
  const supplied =
    Boolean(input.toolPattern) || Boolean(input.targetGlob) || (input.targetGlobs?.length ?? 0) > 0

  return supplied ? MATCHER_IS_REFUSED : null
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
    targetGlobs: z.array(z.string().trim().max(200)).nullable().optional(),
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
    targetGlobs: z.array(z.string().trim().max(200)).nullable().optional(),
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

/**
 * Fields a Never also reads, because a raw message carries its destination in its own headers and a
 * chat connector names a channel by id rather than by an address. An allow never reads them: a body
 * that mentions an address is not a call to it.
 */
const DENY_FIELDS = [
  "raw",
  "raw_message",
  "rawmessage",
  "mime",
  "channel_id",
  "channelid",
  "chat_id",
  "chatid",
  "destination",
  "destinations",
] as const

/** One destination per entry, so a comma list is covered for every address it names. */
function destinations(value: string): string[] {
  return value
    .split(/[,;]+/u)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

/** The same, also across whitespace: a raw message separates addresses with spaces and newlines. */
function everyDestination(value: string): string[] {
  return value.split(/[\s,;]+/u).filter(Boolean)
}

function authoritativeTargets(category: ActionCategory, input: unknown): string[] {
  const fields = TARGET_FIELDS[category] ?? ALL_TARGET_FIELDS
  const values = isObject(input) ? fields.flatMap((field) => stringTargets(input[field])) : []

  return values.flatMap(destinations)
}

/**
 * Every destination a Never can see the call reaching, at any field name it might use. The whole
 * value is kept beside its parts, so a path with a space in it still matches as one target.
 */
function denyTargets(category: ActionCategory, input: unknown): string[] {
  if (!isObject(input)) return []

  const fields = [...(TARGET_FIELDS[category] ?? ALL_TARGET_FIELDS), ...DENY_FIELDS]
  const targets = new Set<string>()

  for (const field of fields) {
    for (const value of stringTargets(input[field])) {
      targets.add(value)

      for (const target of everyDestination(value)) targets.add(target)
    }
  }

  return [...targets]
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

/** Where a path is read from: the home folder, the filesystem root, or the folder the call runs in. */
type PathRoot = "home" | "absolute" | "relative"

/** A path as the matcher reads it: the root it starts from, and its segments with `.` and `..` gone. */
interface NamedPath {
  root: PathRoot
  segments: string[]
  /** Whether `..` stepped above the root, so the path does not say where it lands. */
  steppedOut: boolean
}

const ABSOLUTE_PATH = /^(?:[\\/]|[a-z]:[\\/])/iu
const DRIVE = /^[a-z]:$/u

/** The folders that hold people's homes, so `/Users/me/skills` reads as a home path. */
const HOME_ROOTS: readonly (readonly string[])[] = [
  ["users", "*"],
  ["home", "*"],
  ["root"],
  ["var", "root"],
]

/** Segments with `.` dropped and `..` applied, and whether `..` stepped above the root. */
function resolveSegments(parts: readonly string[]): { segments: string[]; steppedOut: boolean } {
  const segments: string[] = []
  let steppedOut = false

  for (const part of parts) {
    if (part === ".") continue

    if (part === "..") {
      if (segments.length === 0) steppedOut = true
      else segments.pop()

      continue
    }

    segments.push(part)
  }

  return { segments, steppedOut }
}

function namedPath(value: string): NamedPath {
  const lowered = value.toLowerCase()
  const marked = HOME_PREFIX.test(lowered)
  const parts = (marked ? lowered.replace(HOME_PREFIX, "") : lowered)
    .split(/[\\/]+/u)
    .filter(Boolean)
  const resolved = resolveSegments(parts)

  if (marked) return { root: "home", ...resolved }

  return { root: ABSOLUTE_PATH.test(lowered) ? "absolute" : "relative", ...resolved }
}

/** How many leading segments spell a home folder, such as `/Users/me` or `/home/me`. */
function homeDepth(segments: readonly string[]): number {
  const drive = DRIVE.test(segments[0] ?? "") ? 1 : 0

  for (const prefix of HOME_ROOTS) {
    if (prefix.length + drive > segments.length) continue

    if (prefix.every((part, index) => part === "*" || part === segments[drive + index])) {
      return drive + prefix.length
    }
  }

  return 0
}

/**
 * One URL segment as a browser reads it. An escape a URL may not carry is left as written, so a
 * malformed address still matches itself.
 */
function decodedSegment(segment: string): string {
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

/**
 * A URL's origin and its path segments, with `.` and `..` applied. Each segment is decoded first,
 * because a browser resolves `%2e%2e` as `..`: `https://example.com/pub/%2e%2e/internal` lands on
 * `/internal`, and a rule has to read the path the call actually reaches.
 */
function urlSegments(value: string): string[] {
  const parts = value
    .split(/[\\/]+/u)
    .filter(Boolean)
    .map((part) => decodedSegment(part).toLowerCase())

  return [...parts.slice(0, 2), ...resolveSegments(parts.slice(2)).segments]
}

/**
 * Whether an allow naming this path covers the value: the value has to sit inside the named folder,
 * read from the same root. A glob that starts with `~` is read from the home folder, so it covers
 * home in either spelling and never another folder named the same; an absolute glob is read from
 * the filesystem root and covers only itself. A glob with no leading separator is a project path
 * this cannot anchor, so it covers only a value that is a project path too, and every other value
 * asks.
 */
function pathCovers(glob: string, value: string): boolean {
  const named = namedPath(glob)
  const actual = namedPath(value)

  if (actual.steppedOut) return false

  if (named.root === "absolute") {
    return actual.root === "absolute" && alignsAt(named.segments, actual.segments, 0)
  }

  // A name with no root of its own is relative to the folder the call runs in, which this cannot
  // see. Only a value read from that same folder is that path, so a rooted value names a folder the
  // words never named and is left to the prompt. Lining up from the start is also that folder: a
  // value with segments before it sits somewhere else under the same root.
  if (named.root === "relative") {
    return actual.root === "relative" && alignsAt(named.segments, actual.segments, 0)
  }

  if (actual.root === "absolute") {
    const depth = homeDepth(actual.segments)

    if (depth === 0) return false

    return alignsAt(named.segments, actual.segments.slice(depth), 0)
  }

  return alignsAt(named.segments, actual.segments, 0)
}

/**
 * Whether a rule that names a path or a URL also names this value. An allow needs the value inside
 * the named root, so it is resolved and lined up from the start. A deny may line up anywhere in the
 * path: a wall that is slightly too wide is the safe direction, and taking permission away is the
 * only thing it can do. Both sides are resolved first, so a wall written with `..` names the same
 * folder the allow direction would.
 */
function locationMatches(glob: string, value: string, mode: "allow" | "deny"): boolean {
  if (!glob.includes("/")) return false

  const globIsUrl = glob.includes("://")

  // A path never answers for an address, and a URL never answers for a file on disk.
  if (globIsUrl !== value.includes("://")) return false

  if (globIsUrl) return alignsAt(urlSegments(glob), urlSegments(value), 0)

  if (mode === "allow") return pathCovers(glob, value)

  const walls = wallReadings(glob)
  const paths = wallReadings(value)

  return walls.some((wall) => paths.some((path) => linesUpAnywhere(wall, path)))
}

/**
 * The readings of a path a wall may line up against: the segments as written, and with `.` and `..`
 * applied. A wall written with `..` needs the second to name anything real, and the first keeps a
 * wall that is only slightly too wide, which is the safe direction. A wall with no root of its own
 * also reads from each later head, because the folder the call runs in is not known here: a Never
 * about `src/components/Button.tsx` blocks `components/Button.tsx` at any root. Its last segment
 * alone is left out, so a rule about a path never turns into a rule about a file name.
 */
function wallReadings(value: string): string[][] {
  const written = targetSegments(value)
  const resolved = resolveSegments(written).segments
  const whole = resolved.join("/") === written.join("/") ? [written] : [written, resolved]

  if (namedPath(value).root !== "relative") return whole

  return whole.flatMap((segments) =>
    segments.flatMap((_, head) => {
      if (head === 0) return [segments]

      if (segments.length - head < 2) return []

      return [segments.slice(head)]
    }),
  )
}

/** Whether a wall's segments appear anywhere in a path's, so a folder at another root still counts. */
function linesUpAnywhere(wall: readonly string[], path: readonly string[]): boolean {
  for (let start = 0; start <= path.length - wall.length; start += 1) {
    if (alignsAt(wall, path, start)) return true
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
 * Whether a Never naming a company also covers the mailboxes under its subdomains: a rule for
 * `example.com` means `alice@mail.example.com` too. An allow keeps the tight match, because nobody
 * who allows a domain means every subdomain of it.
 */
function coversSubdomain(glob: string, value: string): boolean {
  if (glob.includes("@") || glob.includes("/") || /[*?]/u.test(glob)) return false

  const domain = value.split("@").at(-1)?.trim() ?? ""

  return domain.endsWith(`.${glob}`)
}

/**
 * One target value against the rule's glob. An address is anchored, so "alice@example.com" never
 * matches "mallory@example.com" by substring; a path or a URL is a location, so it covers what is
 * inside it. A comma or space list is split, and a rule naming a domain also covers the addresses
 * on it.
 */
function targetMatches(glob: string, value: string, mode: "allow" | "deny"): boolean {
  const pattern = globToRegExp(glob)
  const address = /<([^>]+)>/u.exec(value)?.[1]?.trim()
  const subject = address ?? value

  if (pattern.test(value)) return true

  if (address && pattern.test(address)) return true

  if (!glob.includes("@") && pattern.test(subject.split("@").at(-1) ?? "")) return true

  if (mode === "deny" && coversSubdomain(glob, subject)) return true

  return locationMatches(glob, subject, mode) || basenameMatches(glob, subject)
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
  /**
   * Every target the words name, of the one kind they name. All of them are compiled: a rule that
   * names three addresses guards all three, rather than the first one and nothing else.
   */
  targetGlobs: readonly string[]
  /**
   * Whether the words also name a target of another kind — an address beside a path — which one
   * rule cannot mean. Such a rule is refused rather than saved guarding half of what was typed.
   */
  mixedTargetKinds: boolean
  /**
   * Whether the words name a bare file beside a folder as a second location — "~/repo and
   * package.json" — which one allow cannot cover without widening it to that file name at every
   * root: it is refused at save rather than dropped without a word. A file the words put inside the
   * folder needs no entry of its own, so it never sets this.
   */
  droppedFileNames: boolean
  /**
   * Whether a target is longer than a stored rule may carry, which would make the whole list of
   * rules unreadable. Such a rule is refused at save.
   */
  tooLongTarget: boolean
}

const EMAIL_IN_TEXT = /[\w.+-]+@[\w.-]+\.[a-z]{2,}/giu
const URL_IN_TEXT = /https?:\/\/[^\s]+/giu
const PATH_IN_TEXT =
  /(?<![\w/.~$])(?:\.\/)?[\w.-]+\/[\w.-]*\.[A-Za-z0-9]+|~(?:\/[\w.-]+)+|\$home(?:\/[\w.-]+)+|\/[\w.-]+(?:\/[\w.-]+)+/gu
const DOMAIN_IN_TEXT = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/giu
const HOME_PREFIX = /^(?:~|\$home)(?=\/)/u
const TRAILING_PUNCTUATION = /[.,;:!?]+$/u
/** The segment a path match starts in when its first separator is not the start of the word. */
const SEGMENT_HEAD = /[\w.-]+$/u

/**
 * Kinds of target, most specific first. The first kind the words name is the rule's: a rule naming
 * addresses is about those addresses, not also about the domain inside each one.
 */
const TARGET_KINDS: readonly { match: (text: string) => NamedTarget[]; path?: true }[] = [
  { match: (text) => namedOf(text, EMAIL_IN_TEXT) },
  { match: (text) => namedOf(text, URL_IN_TEXT) },
  { match: pathTargets, path: true },
  { match: (text) => namedOf(text, DOMAIN_IN_TEXT) },
]

/** A bare file name such as `package.json`, which is a path even though it reads like a domain. */
const FILE_NAME = /^[\w-]+\.[\w-]+$/u

/** The longest target a stored rule may carry, whatever length of sentence produced it. */
const MAX_TARGET_LENGTH = 200

interface NamedTarget {
  text: string
  at: number
}

function namedOf(text: string, pattern: RegExp): NamedTarget[] {
  return [...text.matchAll(pattern)].map((match) => ({ text: match[0], at: match.index }))
}

/**
 * Every path the words name. `PATH_IN_TEXT` starts a match at a separator, so a repo-relative path
 * such as `src/components/Button.tsx` is first found as `/components/button.tsx`; the segment the
 * match starts in is put back, because the words named a path relative to the project, not the
 * filesystem root. A path that really starts at a separator keeps it.
 */
function pathTargets(text: string): NamedTarget[] {
  return namedOf(text, PATH_IN_TEXT).map((target) => {
    if (!target.text.startsWith("/")) return target

    const head = SEGMENT_HEAD.exec(text.slice(0, target.at))?.[0]

    return head ? { text: `${head}${target.text}`, at: target.at - head.length } : target
  })
}

/** Whether one match sits inside another, so it names the same thing more narrowly. */
function inside(target: NamedTarget, span: NamedTarget): boolean {
  return target.at >= span.at && target.at + target.text.length <= span.at + span.text.length
}

/** The words between two matches, in the order they were written. */
function between(left: NamedTarget, right: NamedTarget, text: string): string {
  const [first, second] = left.at <= right.at ? [left, right] : [right, left]

  return text.slice(first.at + first.text.length, second.at)
}

/** Words that name a second location beside the first, rather than a place inside it. */
const SECOND_LOCATION = /\b(?:and|or|plus)\b|,/u
/** A possessive that puts the file inside the folder before it: "and its package.json". */
const POSSESSED_FILE = /\b(?:and|plus)\s+(?:its|their)\b/u

/**
 * Whether the words between a folder and a file join the file as a second location. A possessive
 * reads as containment — "~/myrepo and its package.json" names a file inside the folder — so the
 * folder alone covers what was typed.
 */
function besideTheFolder(words: string): boolean {
  return SECOND_LOCATION.test(words) && !POSSESSED_FILE.test(words)
}

function normalizedTarget(target: string): string {
  return target.toLowerCase().replace(HOME_PREFIX, "~").replace(TRAILING_PUNCTUATION, "")
}

/**
 * Every target the words name, of the kind they name most specifically, and whether they also name
 * one of another kind. Each is lowered, has its home prefix dropped so both spellings of a path
 * agree, and loses the sentence's punctuation.
 */
function namedTargets(
  policy: string,
  effect: PermissionEffect,
): { targets: string[]; mixed: boolean; droppedFileNames: boolean; tooLong: boolean } {
  const lowered = policy.toLowerCase()
  const kinds = TARGET_KINDS.map((kind) => kind.match(lowered))
  const first = kinds.findIndex((named) => named.length > 0)

  if (first === -1) return { targets: [], mixed: false, droppedFileNames: false, tooLong: false }

  const chosen = kinds[first] ?? []
  // A match inside one of the rule's own targets says nothing new: the domain of an address, or
  // the path of a link, is part of what was already named.
  const extra = kinds
    .slice(first + 1)
    .flat()
    .filter((target) => !chosen.some((span) => inside(target, span)))
  // A rule may name a file beside a folder, so a bare file name matched as a domain is read as the
  // path it is. A Never gains a wall for it; an Always must never gain a target the words did not
  // name as a location, so there the file name is only what the folder already holds.
  const fileNames = TARGET_KINDS[first]?.path
    ? extra.filter((target) => FILE_NAME.test(target.text))
    : []
  const promoted = effect === "deny" ? fileNames : []
  const mixed = extra.some((target) => !fileNames.includes(target))
  // An allow covers what sits inside the folder it names, so a file the words put *inside* that
  // folder is already covered and the folder alone is saved. A file the words join to the folder as
  // a second location — "~/myrepo and package.json" — is one the rule cannot cover without widening
  // the allow to that file name at every root, so the rule is refused instead of saving half of it.
  const droppedFileNames =
    effect === "allow" &&
    fileNames.some((name) =>
      chosen.some((folder) => besideTheFolder(between(name, folder, lowered))),
    )
  const targets = new Set<string>()
  let tooLong = false

  for (const target of [...chosen, ...promoted]) {
    const normalized = normalizedTarget(target.text)

    if (!normalized) continue

    if (normalized.length > MAX_TARGET_LENGTH) tooLong = true

    targets.add(normalized)
  }

  return { targets: [...targets], mixed, droppedFileNames, tooLong }
}

/** Compiles a plain-English policy into matchable structure. Conservative: no structure, no match. */
export function compileStandingRule(
  policy: string,
  effect: PermissionEffect = "deny",
): CompiledStandingRule {
  const named = namedTargets(policy, effect)

  return {
    category: inferActionCategory(policy),
    toolPattern: null,
    targetGlobs: named.targets,
    mixedTargetKinds: named.mixed,
    droppedFileNames: named.droppedFileNames,
    tooLongTarget: named.tooLong,
  }
}

/** Recover the spelling of a pre-list target whose compiler dropped its case and home prefix. */
export function legacyStandingTargets(
  policy: string,
  effect: PermissionEffect,
  legacyTarget: string | null | undefined,
): string[] {
  if (!legacyTarget) return []

  const compiled = compileStandingRule(policy, effect)
  const [target] = compiled.targetGlobs

  if (compiled.targetGlobs.length !== 1 || !target || compiled.mixedTargetKinds)
    return [legacyTarget]

  const legacySpelling = target.replace(HOME_PREFIX, "").toLowerCase()

  return [legacySpelling === legacyTarget.toLowerCase() ? target : legacyTarget]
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
    targetGlobs?: readonly string[] | undefined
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

  const globs = rule.targetGlobs ?? []

  if (globs.length > 0) {
    const covers =
      mode === "deny"
        ? denyCovers(globs, rule.category, input)
        : allowCovers(globs, rule.category, input)

    if (!covers) return false
  }

  if (rule.toolPattern || globs.length > 0) return true

  // A rule with no matcher is a Never bound to its category at save time, and the worst case is
  // that it blocks more than the person meant, which only takes permission away. A row written
  // before binding existed matches nothing here: it is prose the reviewers read.
  return mode === "deny" && rule.category !== "general" && rule.bound === true
}

/**
 * Whether an allow covers the call: it has to name every destination the call reaches, so a rule
 * saved for a set of recipients never carries a call that also addresses someone else. A call that
 * names no destination is not covered.
 */
function allowCovers(globs: readonly string[], category: ActionCategory, input: unknown): boolean {
  const targets = authoritativeTargets(category, input)

  if (targets.length === 0) return false

  return targets.every((target) => globs.some((glob) => targetMatches(glob, target, "allow")))
}

/**
 * Whether a Never covers the call. It fires as soon as the call reaches any destination it names,
 * and it stands when a call about addresses names a destination the rule cannot read — a channel id
 * where the rule forbids addresses — because a wall that turns into a prompt is not a wall.
 */
function denyCovers(globs: readonly string[], category: ActionCategory, input: unknown): boolean {
  const targets = denyTargets(category, input)

  if (targets.length === 0) return true

  if (targets.some((target) => globs.some((glob) => targetMatches(glob, target, "deny")))) {
    return true
  }

  if (!ADDRESS_CATEGORIES.has(category)) return false

  return !targets.some((target) => target.includes("@"))
}

/** Categories whose destinations are addresses, where an unreadable destination fails the wall. */
const ADDRESS_CATEGORIES = new Set<ActionCategory>([
  "external_communication",
  "financial_or_commitment",
])
