import { carriesOutsideText } from "@vex/core/chat/provenance"
import {
  ListPermissionAuditsInput,
  type PendingConsent,
  type PermissionAudit,
  type PermissionBasis,
  type StandingPermission,
} from "@vex/core/protocol/permissions"
import {
  classifyToolCall,
  isMutatingToolCall,
  type CliClassificationHint,
} from "@vex/core/rules/classify"
import {
  argsHash,
  canonicalJson,
  isUntrustedToolName,
  proposalInput,
  type HistoryObservation,
  type PermissionEvalContext,
} from "@vex/core/rules/context"
import { readBareConfirmation } from "@vex/core/rules/conversation"
import {
  evaluatePermission,
  type EvaluatePermissionInput,
  type PermissionEvaluation,
} from "@vex/core/rules/evaluate"
import type { ToolDef } from "@vex/core/tools/schema"
import { hasKey, isNonEmptyString, isString } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"
import { createAutoGuardEndpoint } from "@vex/engines/auto-guard-endpoint"
import { createCloudGuardianReviewers } from "@vex/engines/permission-review"
import {
  consumePendingConsent,
  recentPermissionAudits,
  recordPermissionAudit,
  savePendingConsent,
} from "@vex/server/chat/consent-store"
import { permissionHistory, threadToolEventsTail } from "@vex/server/chat/history-store"

import type { BotHost } from "./host"
import type { TurnTools } from "./types"

/** The settle function a deferred promise holds until its executor has run. */
function unsettled(): void {}

/** A promise whose settle function the caller calls later. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = unsettled

  const promise = new Promise<void>((settle) => {
    resolve = settle
  })

  return { promise, resolve }
}

function formatUntrustedToolSnippet(toolName: string, output: JsonValue): string {
  const raw = isString(output) ? output : canonicalJson(output)

  return `${toolName}: ${raw.replace(/\s+/g, " ").trim().slice(0, 320)}`
}

/** Records external/untrusted tool output into the active turn so later calls inspect its origin. */
export function recordTurnObservation(turn: TurnTools, def: ToolDef, output: JsonValue): void {
  if (def.origin.kind === "mcp" || isUntrustedToolName(def.name)) {
    turn.untrustedObservations.push(formatUntrustedToolSnippet(def.name, output))
  }
}

/**
 * Serializes non-intrinsic permission checks inside one turn so concurrent LLM tool calls inspect
 * completed untrusted observations and cannot race into duplicate asks or cache misses.
 */
export async function enqueuePermissionCheck<T>(
  turn: TurnTools,
  waitForReads: boolean,
  run: () => Promise<T>,
): Promise<T> {
  const previous = turn.evalLock
  const { promise, resolve: release } = deferred()

  turn.evalLock = promise

  await previous

  if (waitForReads && turn.pendingReads.size > 0) {
    // A stopped turn must not wait forever on a hung read.
    const aborted = new Promise<void>((resolve) => {
      if (turn.stop.signal.aborted) {
        resolve()

        return
      }

      turn.stop.signal.addEventListener("abort", () => resolve(), { once: true })
    })

    await Promise.race([Promise.allSettled(turn.pendingReads), aborted])
  }

  try {
    return await run()
  } finally {
    release()
  }
}

/** Whether this tool's output comes from outside the trust boundary. */
export function isUntrustedRead(_turn: TurnTools, def: ToolDef): boolean {
  return def.origin.kind === "mcp" || isUntrustedToolName(def.name)
}

/**
 * Reserves a slot in the turn's in-flight untrusted reads from inside the permission lock, so a
 * mutating call evaluated afterwards waits for this read's output instead of racing past it.
 * Returns the release function to call once dispatch settles.
 */
export function beginUntrustedRead(turn: TurnTools, def: ToolDef): (() => void) | null {
  if (!isUntrustedRead(turn, def)) return null

  const { promise, resolve: release } = deferred()

  turn.pendingReads.add(promise)

  return () => {
    turn.pendingReads.delete(promise)
    release()
  }
}

/** Builds the trusted-vs-untrusted evaluation context for one proposed action. */
export function buildPermissionEvalContext(
  host: Pick<BotHost, "storage"> & Partial<Pick<BotHost, "state">>,
  turn: TurnTools,
): PermissionEvalContext {
  const redactor = host.state?.redactions.get(turn.turnId)?.redactor
  const safe = (text: string) => redactor?.text(text) ?? text
  const messages = permissionHistory(host.storage, turn.threadId, 14)
  const trustedUserMessages: string[] = []
  const untrustedObservations: string[] = [...turn.untrustedObservations]
  const history: HistoryObservation[] = []
  // Untrusted tool output this turn has already read counts; Vex's own prompts do not.
  let readExternalContent = turn.untrustedObservations.length > 0

  for (const { message, ownerAuthored } of messages) {
    const text = message.text.trim()

    if (!text) continue

    if (message.role !== "user") {
      history.push({ role: "assistant", text, untrusted: true })

      continue
    }

    if (carriesOutsideText(message) || (!ownerAuthored && message.origin !== "synthetic")) {
      readExternalContent = true
    }

    if (ownerAuthored && !turn.background && readBareConfirmation(text) === "none") {
      trustedUserMessages.push(text)
      history.push({ role: "user", text, untrusted: false })
    } else {
      untrustedObservations.push(text)
      history.push({ role: "system", text, untrusted: true })
    }
  }

  if (turn.trustedPrompt && !trustedUserMessages.includes(turn.trustedPrompt)) {
    trustedUserMessages.push(turn.trustedPrompt)
  }

  const toolNamesByCallId = new Map<string, string>()

  for (const record of threadToolEventsTail(host.storage, turn.threadId, 24)) {
    if (record.event.type === "tool_start") {
      toolNamesByCallId.set(record.event.callId, record.event.name)
    } else if (record.event.type === "tool_end") {
      const name = toolNamesByCallId.get(record.event.callId) ?? "tool"
      const def = turn.defs.get(name)
      const untrusted = def?.origin.kind === "mcp" || isUntrustedToolName(name)
      const snippet = formatUntrustedToolSnippet(name, record.event.output)

      if (untrusted) {
        untrustedObservations.push(snippet)
        readExternalContent = true
      }

      history.push({ role: "tool", text: snippet, untrusted, toolName: name })
    }
  }

  // The entries were built above for this context alone, so they are redacted in place.
  for (const entry of history) {
    entry.text = safe(entry.text)

    if (entry.toolName) entry.toolName = safe(entry.toolName)
  }

  return {
    botId: turn.botId,
    botName: safe(turn.botName),
    threadId: turn.threadId,
    turnId: turn.turnId,
    channel: turn.background ? "background" : "chat",
    background: turn.background,
    trustedUserMessages: trustedUserMessages.map(safe),
    currentInstruction: safe(turn.trustedPrompt),
    untrustedObservations: untrustedObservations.map(safe),
    readExternalContent,
    history,
    standingPermissions: turn.standingPermissions,
    ownerAllowedClasses: turn.legacyAllowed,
    pendingConsents: [],
    denialsThisTurn: turn.denialsThisTurn,
  }
}

const DESK_REVIEW_CATEGORIES = new Set([
  "destructive_or_irreversible",
  "financial_or_commitment",
  "external_communication",
  "publishing_or_sharing",
])

/**
 * Whether a Desk card tap may run a call without a second review: only a benign, flag-free,
 * non-critical draft. Seeing a draft is not approval of the exact arguments.
 */
export function deskPreApprovalEligible(def: ToolDef, input: JsonValue): boolean {
  const descriptor = classifyToolCall(def, input)

  return (
    descriptor.risk === "safe" &&
    descriptor.untrustedRiskFlags.length === 0 &&
    !DESK_REVIEW_CATEGORIES.has(descriptor.category) &&
    descriptor.category !== "system_or_credentials"
  )
}

/** Formats plain-English instruction returned to the model when user consent is needed. */
export function conversationalAskMessage(
  evaluation: PermissionEvaluation,
  consent: PendingConsent,
): string {
  const details = consent.detail ? ` (${consent.detail})` : ""

  return (
    `PAUSE AND ASK THE USER FIRST: "${consent.summary}${details}". ` +
    `${evaluation.reason} Do NOT retry this tool right now and do NOT search for another way around it. ` +
    "Vex will show the request at the end of this reply. Wait for the user to answer it."
  )
}

/** Formats constructive feedback when an action is denied so the agent picks a safer path. */
export function alternativeGuidanceMessage(evaluation: PermissionEvaluation): string {
  const nextStep = evaluation.alternative ? ` Safer next step: ${evaluation.alternative}` : ""

  return `Not run (${evaluation.reason}).${nextStep}`
}

function hasActiveDenyRule(rules: readonly StandingPermission[], botId: number): boolean {
  return rules.some(
    (rule) =>
      rule.enabled && rule.effect === "deny" && (rule.scope === "team" || rule.botId === botId),
  )
}

/**
 * The checks that hold before any review: a saved per-class Never from before the standing rules
 * (still honoured until migrated) and an unreadable rule set. A Desk tap passes through here too,
 * because a tap skips the ask, never the recorded boundary.
 */
export function policyHoldReason(
  turn: TurnTools,
  opts: { def: ToolDef; input: JsonValue; cli?: CliClassificationHint | undefined },
): { reason: string; reviewer: "legacy-rule" | "policy-unavailable" } | null {
  if (turn.legacyDenied.has(opts.def.actionClass)) {
    return {
      reason: `An older saved rule blocks this kind of action (${opts.def.actionClass}). Remove it to allow this again.`,
      reviewer: "legacy-rule",
    }
  }

  // A mode switch is not a read: it changes what the CLI will then do without asking.
  const mutating = isMutatingToolCall(opts.def, opts.input) || opts.cli?.kind === "switch_mode"

  if (turn.policyUnavailable && mutating) {
    return {
      reason:
        "I could not read your permission rules, so I stopped before doing anything that changes state.",
      reviewer: "policy-unavailable",
    }
  }

  return null
}

/** Updates the gate's policy and discards cached allows if the rules changed. */
export async function refreshStandingPermissions(turn: TurnTools): Promise<boolean> {
  if (!turn.loadStanding) return false

  const { rules, ok } = await turn.loadStanding()
  const changed =
    turn.policyUnavailable !== !ok ||
    JSON.stringify(turn.standingPermissions) !== JSON.stringify(rules)

  if (changed) {
    turn.policyUnavailable = !ok
    turn.standingPermissions = rules
    turn.turnRuleAllows.clear()
  }

  return changed
}

/** Evaluates a proposed built-in, MCP, browser, or CLI action, logging an audit entry and handling consents. */
export async function evaluateActionPermission(
  host: BotHost,
  turn: TurnTools,
  opts: {
    def: ToolDef
    input: JsonValue
    cli?: CliClassificationHint | undefined
    binding?: JsonValue | undefined
    approvedConsent?: PendingConsent | undefined
  },
): Promise<PermissionEvaluation> {
  assertToolTurnActive(turn)

  const redactor = host.state?.redactions.get(turn.turnId)?.redactor
  const safe = (text: string) => redactor?.text(text) ?? text
  const safeBasis = (basis: PermissionBasis): PermissionBasis => {
    switch (basis.kind) {
      case "standing-rule":
        return { ...basis, policy: safe(basis.policy) }
      case "owner-instruction":
        return { ...basis, excerpt: safe(basis.excerpt) }
      default:
        return basis
    }
  }
  const preDescriptor = classifyToolCall(opts.def, opts.input, opts.cli)
  const observationCount = turn.untrustedObservations.length
  // Cache only an identical proposal: one verified allow never covers sibling tools or new args.
  // The CLI scope is part of the proposal because a CLI's raw input may be empty.
  const proposalHash = await argsHash(opts.def.name, proposalInput(opts.input, opts.binding))
  const cacheKey = `${opts.def.name}:${opts.cli?.scope ?? ""}:${proposalHash}`

  assertToolTurnActive(turn)
  await refreshStandingPermissions(turn)
  assertToolTurnActive(turn)

  const held = policyHoldReason(turn, { def: opts.def, input: opts.input, cli: opts.cli })

  if (held) {
    recordPermissionAudit(host.storage, {
      threadId: turn.threadId,
      turnId: turn.turnId,
      toolName: safe(opts.def.name),
      category: preDescriptor.category,
      summary: safe(preDescriptor.summary),
      verdict: "hard_block",
      reason: held.reason,
      reviewer: held.reviewer,
    })

    return {
      verdict: "hard_block",
      descriptor: preDescriptor,
      argsHash: proposalHash,
      reason: held.reason,
      reviewer: held.reviewer,
      auto200m2: null,
      cloudJudgment: null,
    }
  }

  const cached = turn.turnRuleAllows.get(cacheKey)
  // Reuse only a decision that recorded why it was allowed: an allow without a basis is not a
  // decision this gate can stand behind a second time.
  const canReuseStandingAllow =
    cached?.observations === observationCount &&
    cached.basis !== undefined &&
    preDescriptor.risk !== "critical" &&
    preDescriptor.untrustedRiskFlags.length === 0 &&
    !hasActiveDenyRule(turn.standingPermissions, turn.botId)

  if (!opts.approvedConsent && canReuseStandingAllow && cached?.basis) {
    const hash = proposalHash
    const reason = `Allowed by standing permission already verified this turn (${preDescriptor.summary.toLowerCase()}).`

    recordPermissionAudit(host.storage, {
      threadId: turn.threadId,
      turnId: turn.turnId,
      toolName: safe(opts.def.name),
      category: preDescriptor.category,
      summary: safe(preDescriptor.summary),
      verdict: "allow",
      reason: safe(reason),
      reviewer: "standing-rule",
      basis: safeBasis(cached.basis),
    })

    return {
      verdict: "allow",
      descriptor: preDescriptor,
      argsHash: hash,
      basis: cached.basis,
      reason,
      reviewer: "standing-rule",
      auto200m2: null,
      cloudJudgment: null,
    }
  }

  const context = buildPermissionEvalContext(host, turn)
  const policyUnavailable = turn.policyUnavailable
  const consent = opts.approvedConsent

  if (consent?.threadId === turn.threadId && consent.argsHash === proposalHash) {
    context.pendingConsents = [{ ...consent, status: "approved" }]
  }

  const autoUrl =
    hasKey(host.env, "AUTO_GUARD_URL") && isNonEmptyString(host.env.AUTO_GUARD_URL)
      ? host.env.AUTO_GUARD_URL.trim()
      : undefined
  const autoToken =
    hasKey(host.env, "AUTO_GUARD_TOKEN") && isNonEmptyString(host.env.AUTO_GUARD_TOKEN)
      ? host.env.AUTO_GUARD_TOKEN.trim()
      : undefined
  const platformTypeSafe =
    hasKey(host.env, "TYPESAFE_API_KEY") && isNonEmptyString(host.env.TYPESAFE_API_KEY)
      ? host.env.TYPESAFE_API_KEY.trim()
      : undefined

  // No binding and no key means no cloud reviewer, not a broken one. A reviewer that is there and
  // answers nothing is a failure, and that asks.
  const hasCloudReviewer =
    hasKey(host.env, "AI") || Boolean(platformTypeSafe) || Boolean(turn.byokTypeSafeKey)
  const cloudReviewers = hasCloudReviewer
    ? createCloudGuardianReviewers({
        engineDeps: { ai: host.env.AI, gatewayId: host.env.AI_GATEWAY_ID },
        byokTypeSafeKey: turn.byokTypeSafeKey,
        platformTypeSafeKey: platformTypeSafe,
      })
    : undefined

  const autoReviewers: NonNullable<EvaluatePermissionInput["autoReviewers"]> = {}

  if (turn.runnerCanGuard) {
    autoReviewers.runnerGuard = (prompt: string) =>
      host.env.RUNNER_HUB.getByName(turn.userId).reviewWithGuard(prompt)
  }

  if (autoUrl) autoReviewers.endpoint = createAutoGuardEndpoint({ url: autoUrl, token: autoToken })

  const evalInput: EvaluatePermissionInput = {
    def: opts.def,
    input: opts.input,
    context,
    autoReviewers,
  }

  if (redactor?.active) {
    evalInput.reviewContext = {
      ...context,
      standingPermissions: context.standingPermissions.map((rule) => ({
        ...rule,
        policy: safe(rule.policy),
        ...(rule.toolPattern ? { toolPattern: safe(rule.toolPattern) } : {}),
        ...(rule.targetGlobs.length > 0
          ? { targetGlobs: rule.targetGlobs.map((glob) => safe(glob)) }
          : {}),
      })),
    }
  }

  if (cloudReviewers) evalInput.cloudReviewers = cloudReviewers

  if (opts.cli) evalInput.cli = opts.cli

  if (opts.binding !== undefined) evalInput.binding = opts.binding

  if (turn.reviewerLookupFailed) evalInput.reviewersUnavailable = true

  const evaluation = await evaluatePermission(evalInput)

  assertToolTurnActive(turn)

  let settled = evaluation

  if (evaluation.verdict === "allow") await refreshStandingPermissions(turn)

  // Never spend a pending approval, publish a verdict, or cache an allow after Stop.
  assertToolTurnActive(turn)

  if (
    evaluation.verdict === "allow" &&
    (turn.standingPermissions !== context.standingPermissions ||
      turn.policyUnavailable !== policyUnavailable)
  ) {
    settled = {
      ...evaluation,
      verdict: "hard_block",
      basis: undefined,
      consumedConsentId: undefined,
      reason: "Permission rules changed during review. Ask for the action again.",
      reviewer: "fail-closed",
    }
  } else if (consent && evaluation.verdict === "allow") {
    const claimed =
      evaluation.consumedConsentId === consent.id &&
      consumePendingConsent(host.storage, consent.id, Date.now(), "pending")

    if (!claimed) {
      settled = {
        ...evaluation,
        verdict: "hard_block",
        basis: undefined,
        consumedConsentId: undefined,
        reason: "That approval is no longer available. Ask for the action again.",
        reviewer: "fail-closed",
      }
    }
  } else if (opts.cli && evaluation.verdict === "ask") {
    const reason =
      "This CLI action needs confirmation. Vex can only confirm actions it runs itself."

    if (!turn.gateNote?.includes(reason)) {
      turn.gateNote = turn.gateNote ? `${turn.gateNote}\n\n${reason}` : reason
    }

    settled = {
      ...evaluation,
      verdict: "hard_block",
      reason,
      reviewer: "fail-closed",
    }
  }

  const audit = {
    threadId: turn.threadId,
    turnId: turn.turnId,
    toolName: safe(opts.def.name),
    category: settled.descriptor.category,
    summary: safe(settled.descriptor.summary),
    reason: safe(settled.reason),
    reviewer: settled.reviewer,
  }

  recordPermissionAudit(
    host.storage,
    settled.verdict === "allow"
      ? { ...audit, verdict: "allow", basis: safeBasis(settled.basis) }
      : { ...audit, verdict: settled.verdict },
  )

  if (
    settled.verdict === "allow" &&
    settled.cloudJudgment?.matchesStandingAllow &&
    settled.descriptor.risk !== "critical" &&
    settled.descriptor.untrustedRiskFlags.length === 0
  ) {
    turn.turnRuleAllows.set(cacheKey, { observations: observationCount, basis: settled.basis })
  }

  return settled
}

/** Persists a proposal-bound pending consent when `evaluateActionPermission` returns `"ask"`. */
export function recordAskConsent(
  host: Pick<BotHost, "storage">,
  turn: TurnTools,
  evaluation: PermissionEvaluation,
  opts: { toolName: string; actionClass: string; input: JsonValue },
): PendingConsent {
  assertToolTurnActive(turn)
  turn.askedConsent = true

  const detail = evaluation.descriptor.targetHint ?? ""

  return savePendingConsent(host.storage, {
    threadId: turn.threadId,
    turnId: turn.turnId,
    toolName: opts.toolName,
    actionClass: opts.actionClass,
    category: evaluation.descriptor.category,
    summary: evaluation.descriptor.summary,
    detail,
    argsHash: evaluation.argsHash,
    argsJson: canonicalJson(opts.input),
  })
}

export function assertToolTurnActive(turn: Pick<TurnTools, "stop">): void {
  if (turn.stop.signal.aborted)
    throw new Error("This turn was stopped and can no longer use tools.")
}

/** Recent plain-English permission audits for one bot, callable by UI/API. */
export function listBotPermissionAudits(
  host: Pick<BotHost, "storage">,
  rawInput: ListPermissionAuditsInput,
): PermissionAudit[] {
  const input = ListPermissionAuditsInput.parse(rawInput)
  const query: { threadId?: number; limit: number } = { limit: input.limit }

  if (input.threadId !== undefined) query.threadId = input.threadId

  return recentPermissionAudits(host.storage, query)
}
