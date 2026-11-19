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
import {
  evaluatePermission,
  type EvaluatePermissionInput,
  type PermissionEvaluation,
} from "@vex/core/rules/evaluate"
import type { ToolDef } from "@vex/core/tools/schema"
import { hasKey, isNonEmptyString, isString } from "@vex/core/utils/guards"
import type { JsonValue } from "@vex/core/utils/json"
import { createCloudGuardianReviewers } from "@vex/engines/permission-review"
import { threadMessages, threadToolEventsTail } from "@vex/server/chat/history-store"
import {
  consumePendingConsent,
  recentPermissionAudits,
  recordPermissionAudit,
  savePendingConsent,
} from "@vex/server/chat/permission-store"

import type { BotHost } from "./host"
import type { TurnTools } from "./types"

/** A promise whose settle functions the caller fills in later. */
function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => undefined

  const promise = new Promise<void>((settle) => {
    resolve = settle
  })

  return { promise, resolve }
}

const UNTRUSTED_MESSAGE_PREFIX =
  /^\[(?:Email|Webhook|From\s|Request from\s|Answer from\s|Tool|Delivery body\s|Attached file\s|Watching|Diagnosis)/i

const ROOM_HEADER_PREFIX = /^\[Room\s+"[^"]+":/i
const ROOM_USER_LINE = /^User:\s*(.*)$/
const ROOM_SPEAKER_LINE = /^[A-Z][\w .-]{0,40}:\s/
const SYNTHETIC_CLIENT_PREFIXES = [
  "continue:",
  "edge:",
  "relay:",
  "desk-",
  "check:",
  "hook:",
  "routine:",
  "limit:",
  "link:",
  "opinion:",
  "side:",
  "room:",
  "branch:",
  "mcp:",
]

/** Whether a turn's `clientId` represents a synthetic/automated wake rather than direct human chat. */
export function isSyntheticTurnClientId(clientId: string | null): boolean {
  if (!clientId) return false

  for (const prefix of SYNTHETIC_CLIENT_PREFIXES) {
    if (clientId.startsWith(prefix)) return true
  }

  return false
}

/** Extracts only the human user's words from a Room turn block, treating bot lines as untrusted. */
export function extractRoomHumanText(roomTurnText: string): string {
  const lines = roomTurnText.split("\n")
  const userLines: string[] = []
  let capturingUser = false

  for (const line of lines) {
    const userMatch = ROOM_USER_LINE.exec(line)

    if (userMatch) {
      capturingUser = true
      const body = userMatch[1]?.trim()

      if (body) userLines.push(body)

      continue
    }

    if (line.startsWith("[") || ROOM_SPEAKER_LINE.test(line)) {
      capturingUser = false
      continue
    }

    if (capturingUser && line.trim()) {
      userLines.push(line.trim())
    }
  }

  return userLines.join("\n").trim()
}

/**
 * Separates trusted human user intent from untrusted external or inter-bot messages embedded in a
 * thread's user-slot event (`background`, `speaker`, `[… · information]`, or `[Room …]` blocks).
 */
export function extractTrustedUserText(
  message: { text: string; speaker?: unknown },
  background: boolean,
): { trusted: string | null; untrusted: string | null } {
  const trimmed = message.text.trim()

  if (!trimmed) return { trusted: null, untrusted: null }

  if (background || message.speaker !== undefined) {
    return { trusted: null, untrusted: trimmed }
  }

  if (ROOM_HEADER_PREFIX.test(trimmed)) {
    const humanOnly = extractRoomHumanText(trimmed)

    return {
      trusted: humanOnly || null,
      untrusted: trimmed,
    }
  }

  if (trimmed.includes("· information]") || UNTRUSTED_MESSAGE_PREFIX.test(trimmed)) {
    return { trusted: null, untrusted: trimmed }
  }

  return { trusted: trimmed, untrusted: null }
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
  const { promise, resolve } = deferred()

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
    resolve()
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

  const { promise, resolve } = deferred()

  turn.pendingReads.add(promise)

  return () => {
    turn.pendingReads.delete(promise)
    resolve()
  }
}

/** Builds the trusted-vs-untrusted evaluation context for one proposed action. */
export function buildPermissionEvalContext(
  host: Pick<BotHost, "storage"> & Partial<Pick<BotHost, "state">>,
  turn: TurnTools,
): PermissionEvalContext {
  const redactor = host.state?.redactions.get(turn.turnId)?.redactor
  const safe = (text: string) => redactor?.text(text) ?? text
  const messages = threadMessages(host.storage, turn.threadId)
  const trustedUserMessages: string[] = []
  const untrustedObservations: string[] = [...turn.untrustedObservations]
  const history: HistoryObservation[] = []

  for (const message of messages.slice(-14)) {
    if (message.role === "user") {
      const split = extractTrustedUserText(message, turn.background)

      if (split.trusted) {
        trustedUserMessages.push(split.trusted)
        history.push({ role: "user", text: split.trusted, untrusted: false })
      } else if (split.untrusted) {
        untrustedObservations.push(split.untrusted)
        history.push({ role: "system", text: split.untrusted, untrusted: true })
      }
    } else if (message.text.trim()) {
      history.push({ role: "assistant", text: message.text.trim(), untrusted: false })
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

      if (untrusted) untrustedObservations.push(snippet)

      history.push({ role: "tool", text: snippet, untrusted, toolName: name })
    }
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
    history: history.map((entry) => ({
      ...entry,
      text: safe(entry.text),
      ...(entry.toolName ? { toolName: safe(entry.toolName) } : {}),
    })),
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

  await refreshStandingPermissions(turn)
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

  if (autoUrl) autoReviewers.endpointUrl = autoUrl

  if (autoToken) autoReviewers.endpointToken = autoToken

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

  let settled = evaluation

  if (evaluation.verdict === "allow") await refreshStandingPermissions(turn)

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
