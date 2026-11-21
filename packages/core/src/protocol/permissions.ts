import { z } from "zod"

import { BotId } from "../bots/schema"
import { ThreadId, TurnId } from "../chat/ids"
import { legacyStandingTargets } from "../rules/standing-match"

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

// The rule compiler and matcher live in `rules/standing-match`; they are re-exported here so the
// schema above and existing importers keep one entry point.
export {
  compileStandingRule,
  globMatchesText,
  globToRegExp,
  inferActionCategory,
  legacyStandingTargets,
  standingRuleCovers,
  type CompiledStandingRule,
} from "../rules/standing-match"
