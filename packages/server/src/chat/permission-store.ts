import {
  AddStandingPermissionInput,
  type ActionCategory,
  type PendingConsent,
  type PendingRuleProposal,
  type PermissionAudit,
  PermissionBasis,
  type PermissionReviewer,
  type PermissionVerdict,
  globMatchesText,
  type StandingPermission,
  StandingRuleDraft,
  UpdateStandingPermissionInput,
} from "@vex/core/protocol/permissions"
import { bindStandingRule } from "@vex/core/rules/bind"
import { canonicalJson } from "@vex/core/rules/context"
import { RULE_TOOLS } from "@vex/core/tools/builtin-catalog"
import type { ToolDef } from "@vex/core/tools/schema"
import {
  PendingConsentRow,
  PendingRuleProposalRow,
  PermissionAuditRow,
} from "@vex/server/database/bot-agent"
import {
  StandingPermissionRow,
  targetGlobsOf,
  toStandingPermission,
} from "@vex/server/database/user-hub"

/** Default window (30 minutes) during which a conversational confirmation remains valid. */
export const DEFAULT_CONSENT_TTL_MS = 30 * 60 * 1000

const MAX_AUDITS_KEPT_READ = 100

/** The first target a rule names, kept in `target_glob` for readers written before the list. */
function firstTarget(targets: readonly string[]): string | null {
  return targets[0] ?? null
}

/** The JSON array a row carries, or null when the rule names no target. */
function storedTargets(targets: readonly string[]): string | null {
  return targets.length === 0 ? null : JSON.stringify(targets)
}

/** Converts a SQLite `pending_consents` row to the camelCase protocol shape. */
export function toPendingConsent(row: PendingConsentRow): PendingConsent {
  return {
    id: row.id,
    threadId: row.thread_id,
    turnId: row.turn_id,
    toolName: row.tool_name,
    actionClass: row.action_class,
    category: row.category,
    summary: row.summary,
    detail: row.detail,
    argsHash: row.args_hash,
    status: row.status,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    settledAt: row.settled_at,
    displayedSeq: row.displayed_seq,
  }
}

/** Converts a SQLite `permission_audits` row to the camelCase protocol shape. */
export function toPermissionAudit(row: PermissionAuditRow): PermissionAudit {
  return {
    id: row.id,
    threadId: row.thread_id,
    turnId: row.turn_id,
    toolName: row.tool_name,
    category: row.category,
    summary: row.summary,
    verdict: row.verdict,
    reason: row.reason,
    reviewer: row.reviewer,
    basis: row.basis ? PermissionBasis.parse(JSON.parse(row.basis)) : null,
    createdAt: row.created_at,
  }
}

function toRuleProposal(row: PendingRuleProposalRow): PendingRuleProposal {
  return {
    id: row.id,
    threadId: row.thread_id,
    turnId: row.turn_id,
    botId: row.bot_id,
    draft: StandingRuleDraft.parse(JSON.parse(row.draft)),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    status: row.status,
    displayedSeq: row.displayed_seq,
  }
}

function parseRows<T>(
  raw: readonly Record<string, SqlStorageValue>[],
  parse: (row: unknown) => T,
): T[] {
  const out: T[] = []

  for (const row of raw) {
    out.push(parse(row))
  }

  return out
}

/** Lists standing permissions in UserHub (all rules, or team + one bot when `botId` is passed). */
export function standingPermissionsOf(
  storage: DurableObjectStorage,
  botId?: number,
): StandingPermission[] {
  const rows =
    botId === undefined
      ? storage.sql
          .exec(
            `SELECT id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs,
              source, enabled, bound, created_at, updated_at
               FROM standing_permissions
               ORDER BY CASE WHEN scope = 'team' THEN 0 ELSE 1 END, updated_at DESC`,
          )
          .toArray()
      : storage.sql
          .exec(
            `SELECT id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs,
              source, enabled, bound, created_at, updated_at
               FROM standing_permissions
               WHERE scope = 'team' OR bot_id = ?
               ORDER BY CASE WHEN effect = 'deny' THEN 0 ELSE 1 END, updated_at DESC`,
            botId,
          )
          .toArray()

  return parseRows(rows, (row) => toStandingPermission(StandingPermissionRow.parse(row)))
}

/**
 * Saves a rule only once its words are bound to something the gate can check: the tool they name,
 * a target they name, or (for a Never) the category they are about. Throws in the person's words
 * when nothing in `opts.tools` matches, because a rule the gate cannot match must not exist.
 */
export function saveStandingPermission(
  storage: DurableObjectStorage,
  rawInput: AddStandingPermissionInput,
  now = Date.now(),
  tools: readonly ToolDef[] = RULE_TOOLS,
): StandingPermission {
  const input = AddStandingPermissionInput.parse(rawInput)
  const binding = bindStandingRule(input.policy, { effect: input.effect, tools })

  if (!binding.ok) throw new Error(binding.reason)

  const id = crypto.randomUUID()
  const { toolPattern, targetGlobs, category } = binding

  storage.sql.exec(
    `INSERT INTO standing_permissions (
      id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs, source,
      enabled, bound, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    id,
    input.scope,
    input.botId,
    input.effect,
    input.policy,
    category,
    toolPattern,
    firstTarget(targetGlobs),
    storedTargets(targetGlobs),
    input.source,
    now,
    now,
  )

  return {
    id,
    scope: input.scope,
    botId: input.botId,
    effect: input.effect,
    policy: input.policy,
    category,
    toolPattern,
    targetGlobs: [...targetGlobs],
    source: input.source,
    enabled: true,
    bound: true,
    createdAt: now,
    updatedAt: now,
  }
}

/** Updates an existing standing permission's enabled toggle, wording, or effect. */
export function updateStandingPermission(
  storage: DurableObjectStorage,
  rawInput: UpdateStandingPermissionInput,
  now = Date.now(),
  tools: readonly ToolDef[] = RULE_TOOLS,
): StandingPermission | null {
  const input = UpdateStandingPermissionInput.parse(rawInput)
  const [existingRaw] = storage.sql
    .exec(
      `SELECT id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs,
              source, enabled, bound, created_at, updated_at
         FROM standing_permissions WHERE id = ?`,
      input.id,
    )
    .toArray()

  if (!existingRaw) return null

  const current = StandingPermissionRow.parse(existingRaw)
  const nextEnabled = input.enabled === undefined ? current.enabled : input.enabled ? 1 : 0
  const nextPolicy = input.policy ?? current.policy
  const nextEffect = input.effect ?? current.effect
  // Reworded rules are bound again from their new words, and refused when the new words bind to
  // nothing: a rule the gate cannot match must never exist, however it was edited.
  const effectChanged = nextEffect !== current.effect
  const needsBinding = input.policy !== undefined || effectChanged
  const rebound = needsBinding ? bindStandingRule(nextPolicy, { effect: nextEffect, tools }) : null

  if (rebound && !rebound.ok) throw new Error(rebound.reason)

  const currentTargets = targetGlobsOf(current)

  if (
    effectChanged &&
    input.policy === undefined &&
    rebound?.ok &&
    (rebound.toolPattern !== current.tool_pattern ||
      rebound.category !== current.category ||
      rebound.targetGlobs.length !== currentTargets.length ||
      rebound.targetGlobs.some((target) => !currentTargets.includes(target)))
  ) {
    throw new Error("Enter the rule again to change what it allows or blocks.")
  }

  const nextCategory = rebound?.ok ? rebound.category : current.category
  const nextToolPattern = rebound?.ok ? rebound.toolPattern : current.tool_pattern
  const nextTargetGlobs = rebound?.ok ? rebound.targetGlobs : currentTargets
  const nextBound = rebound?.ok ? 1 : current.bound

  storage.sql.exec(
    `UPDATE standing_permissions
       SET enabled = ?, policy = ?, effect = ?, category = ?, tool_pattern = ?, target_glob = ?,
           target_globs = ?, bound = ?, updated_at = ?
       WHERE id = ?`,
    nextEnabled,
    nextPolicy,
    nextEffect,
    nextCategory,
    nextToolPattern,
    firstTarget(nextTargetGlobs),
    storedTargets(nextTargetGlobs),
    nextBound,
    now,
    input.id,
  )

  return toStandingPermission({
    ...current,
    enabled: nextEnabled,
    policy: nextPolicy,
    effect: nextEffect,
    category: nextCategory,
    tool_pattern: nextToolPattern,
    target_glob: firstTarget(nextTargetGlobs),
    target_globs: storedTargets(nextTargetGlobs),
    bound: nextBound,
    updated_at: now,
  })
}

/** Deletes a standing permission row by id, returning true when a row was removed. */
export function deleteStandingPermission(storage: DurableObjectStorage, id: string): boolean {
  const cursor = storage.sql.exec("DELETE FROM standing_permissions WHERE id = ?", id)

  return cursor.rowsWritten > 0
}

/** What a revocation does to one rule: turns all of it off, or takes named targets out of it. */
type RevokeOutcome = { kind: "off" } | { kind: "narrowed"; globs: string[] }

/** What a revocation names: one tool, some targets, or, naming neither, a category. */
interface RevokeQuery {
  category: ActionCategory
  toolPattern?: string | null | undefined
  targetGlobs?: readonly string[] | undefined
}

/**
 * Turns off the enabled allow rules a revocation names: the rules about one tool, the targets it
 * names inside the rules about them, or, when the words name neither, the rules about that category.
 * A rule that guarded several targets keeps the ones the person did not mention.
 */
export function revokeMatchingStandingAllow(
  storage: DurableObjectStorage,
  opts: RevokeQuery & { botId: number; now?: number | undefined },
): StandingPermission[] {
  const now = opts.now ?? Date.now()
  const rows = storage.sql
    .exec(
      `SELECT id, scope, bot_id, effect, policy, category, tool_pattern, target_glob, target_globs,
              source, enabled, bound, created_at, updated_at
         FROM standing_permissions
         WHERE enabled = 1 AND effect = 'allow' AND (scope = 'team' OR bot_id = ?)`,
      opts.botId,
    )
    .toArray()

  const revoked: StandingPermission[] = []

  for (const raw of rows) {
    const row = StandingPermissionRow.parse(raw)

    const outcome = revokeOutcome(row, opts)

    if (outcome === null) continue

    const kept = outcome.kind === "narrowed" ? outcome.globs : targetGlobsOf(row)
    const enabled = outcome.kind === "narrowed" ? 1 : 0

    storage.sql.exec(
      `UPDATE standing_permissions
         SET enabled = ?, target_glob = ?, target_globs = ?, updated_at = ?
       WHERE id = ?`,
      enabled,
      firstTarget(kept),
      storedTargets(kept),
      now,
      row.id,
    )
    revoked.push(
      toStandingPermission({
        ...row,
        enabled,
        target_glob: firstTarget(kept),
        target_globs: storedTargets(kept),
        updated_at: now,
      }),
    )
  }

  return revoked
}

/** What the revocation's words name in this rule, or null when the rule is not what was revoked. */
function revokeOutcome(row: StandingPermissionRow, opts: RevokeQuery): RevokeOutcome | null {
  const globs = opts.targetGlobs ?? []

  if (opts.toolPattern) {
    const aboutTool =
      Boolean(row.tool_pattern) && globMatchesText(row.tool_pattern ?? "", opts.toolPattern)

    if (!aboutTool) return null

    if (globs.length === 0) return { kind: "off" }
  }

  if (globs.length === 0) return row.category === opts.category ? { kind: "off" } : null

  const stored = targetGlobsOf(row)

  if (stored.length === 0 && opts.toolPattern) return { kind: "off" }

  const kept = stored.filter((glob) => !globs.includes(glob))

  if (kept.length === stored.length) return null

  return kept.length === 0 ? { kind: "off" } : { kind: "narrowed", globs: kept }
}

/** Marks any expired pending or approved consents as `expired` across a BotAgent. */
export function expireStaleConsents(storage: DurableObjectStorage, now = Date.now()): number {
  const cursor = storage.sql.exec(
    `UPDATE pending_consents
       SET status = 'expired', settled_at = ?
       WHERE status IN ('pending', 'approved') AND expires_at <= ?`,
    now,
    now,
  )

  return cursor.rowsWritten
}

/** Returns non-expired `pending` and `approved` consents for one chat thread. */
export function pendingConsentsOf(
  storage: DurableObjectStorage,
  threadId: number,
  now = Date.now(),
): PendingConsent[] {
  expireStaleConsents(storage, now)

  const rows = storage.sql
    .exec(
      `SELECT id, thread_id, turn_id, tool_name, action_class, category, summary, detail,
              args_hash, args_json, status, created_at, expires_at, settled_at, displayed_seq
         FROM pending_consents
         WHERE thread_id = ? AND status IN ('pending', 'approved') AND expires_at > ?
         ORDER BY created_at DESC`,
      threadId,
      now,
    )
    .toArray()

  return parseRows(rows, (row) => toPendingConsent(PendingConsentRow.parse(row)))
}

/** Returns only waiting `pending` proposals in one chat thread. */
export function openPendingConsents(
  storage: DurableObjectStorage,
  threadId: number,
  now = Date.now(),
): PendingConsent[] {
  expireStaleConsents(storage, now)

  const rows = storage.sql
    .exec(
      `SELECT id, thread_id, turn_id, tool_name, action_class, category, summary, detail,
              args_hash, args_json, status, created_at, expires_at, settled_at, displayed_seq
         FROM pending_consents
         WHERE thread_id = ? AND status = 'pending' AND expires_at > ?
         ORDER BY created_at DESC`,
      threadId,
      now,
    )
    .toArray()

  return parseRows(rows, (row) => toPendingConsent(PendingConsentRow.parse(row)))
}

/** Reads the exact arguments for a consent that is still pending in this chat. */
export function pendingConsentArgs(
  storage: DurableObjectStorage,
  threadId: number,
  id: string,
  now = Date.now(),
): string | null {
  const [row] = storage.sql
    .exec<{ args_json: string }>(
      `SELECT args_json FROM pending_consents
        WHERE id = ? AND thread_id = ? AND status = 'pending' AND expires_at > ?`,
      id,
      threadId,
      now,
    )
    .toArray()

  return row?.args_json ?? null
}

/** Saves (or refreshes if identical `tool_name` + `args_hash`) a proposal-bound pending consent. */
export function savePendingConsent(
  storage: DurableObjectStorage,
  opts: {
    threadId: number
    turnId: number
    toolName: string
    actionClass: string
    category: ActionCategory
    summary: string
    detail: string
    argsHash: string
    argsJson: string
    now?: number
    ttlMs?: number
  },
): PendingConsent {
  const now = opts.now ?? Date.now()
  const expiresAt = now + (opts.ttlMs ?? DEFAULT_CONSENT_TTL_MS)
  const [existingRaw] = storage.sql
    .exec(
      `SELECT id, thread_id, turn_id, tool_name, action_class, category, summary, detail,
              args_hash, args_json, status, created_at, expires_at, settled_at, displayed_seq
         FROM pending_consents
         WHERE thread_id = ? AND tool_name = ? AND args_hash = ? AND status = 'pending' AND expires_at > ?
         LIMIT 1`,
      opts.threadId,
      opts.toolName,
      opts.argsHash,
      now,
    )
    .toArray()

  if (existingRaw) {
    const existing = PendingConsentRow.parse(existingRaw)

    // A refresh is a new ask: it gets the new turn and loses its display record, so it is bound
    // only once a message shows it again.
    storage.sql.exec(
      "UPDATE pending_consents SET turn_id = ?, expires_at = ?, displayed_seq = NULL WHERE id = ?",
      opts.turnId,
      expiresAt,
      existing.id,
    )

    return toPendingConsent({
      ...existing,
      turn_id: opts.turnId,
      expires_at: expiresAt,
      displayed_seq: null,
    })
  }

  const id = crypto.randomUUID()

  storage.sql.exec(
    `INSERT INTO pending_consents (
      id, thread_id, turn_id, tool_name, action_class, category, summary, detail,
      args_hash, args_json, status, created_at, expires_at, settled_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL)`,
    id,
    opts.threadId,
    opts.turnId,
    opts.toolName,
    opts.actionClass,
    opts.category,
    opts.summary,
    opts.detail,
    opts.argsHash,
    opts.argsJson,
    now,
    expiresAt,
  )

  return {
    id,
    threadId: opts.threadId,
    turnId: opts.turnId,
    toolName: opts.toolName,
    actionClass: opts.actionClass,
    category: opts.category,
    summary: opts.summary,
    detail: opts.detail,
    argsHash: opts.argsHash,
    status: "pending",
    createdAt: now,
    expiresAt,
    settledAt: null,
    displayedSeq: null,
  }
}

/**
 * Saves a standing allow a reply proposed, replacing any older pending proposal in the same chat:
 * a person can only accept one rule at a time, and the note the assistant sends names this one.
 */
export function saveRuleProposal(
  storage: DurableObjectStorage,
  opts: {
    threadId: number
    turnId: number
    botId: number
    draft: StandingRuleDraft
    now?: number
    ttlMs?: number
  },
): PendingRuleProposal {
  const now = opts.now ?? Date.now()
  const expiresAt = now + (opts.ttlMs ?? DEFAULT_CONSENT_TTL_MS)

  storage.sql.exec(
    `UPDATE pending_rule_proposals SET status = 'expired', settled_at = ?
      WHERE thread_id = ? AND status = 'pending'`,
    now,
    opts.threadId,
  )

  const id = crypto.randomUUID()

  storage.sql.exec(
    `INSERT INTO pending_rule_proposals (
      id, thread_id, turn_id, bot_id, draft, status, created_at, expires_at, settled_at
    ) VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, NULL)`,
    id,
    opts.threadId,
    opts.turnId,
    opts.botId,
    canonicalJson(opts.draft),
    now,
    expiresAt,
  )

  return {
    id,
    threadId: opts.threadId,
    turnId: opts.turnId,
    botId: opts.botId,
    draft: opts.draft,
    createdAt: now,
    expiresAt,
    status: "pending",
    displayedSeq: null,
  }
}

/** Proposals in one chat still waiting for the owner to accept or decline them. */
export function openRuleProposals(
  storage: DurableObjectStorage,
  threadId: number,
  now = Date.now(),
): PendingRuleProposal[] {
  storage.sql.exec(
    `UPDATE pending_rule_proposals SET status = 'expired', settled_at = ?
      WHERE status = 'pending' AND expires_at <= ?`,
    now,
    now,
  )

  const rows = storage.sql
    .exec(
      `SELECT id, thread_id, turn_id, bot_id, draft, status, created_at, expires_at, settled_at,
              displayed_seq
         FROM pending_rule_proposals
         WHERE thread_id = ? AND status = 'pending'
         ORDER BY created_at DESC`,
      threadId,
    )
    .toArray()

  return parseRows(rows, (row) => toRuleProposal(PendingRuleProposalRow.parse(row)))
}

/**
 * Records which assistant message displayed the asks of one turn. Called once the message that
 * carries the ask exists, so a reply can be tied to the request the person is actually looking at.
 */
export function recordDisplayedAsk(
  storage: DurableObjectStorage,
  opts: { threadId: number; turnId: number; seq: number },
): void {
  storage.sql.exec(
    `UPDATE pending_consents SET displayed_seq = ?
      WHERE thread_id = ? AND turn_id = ? AND status = 'pending' AND displayed_seq IS NULL`,
    opts.seq,
    opts.threadId,
    opts.turnId,
  )
  storage.sql.exec(
    `UPDATE pending_rule_proposals SET displayed_seq = ?
      WHERE thread_id = ? AND turn_id = ? AND status = 'pending' AND displayed_seq IS NULL`,
    opts.seq,
    opts.threadId,
    opts.turnId,
  )
}

/** Expires one undisplayable request and clears its content, leaving its scope and timestamps. */
export function discardUndisplayedAsk(
  storage: DurableObjectStorage,
  request: PendingConsent | PendingRuleProposal,
): void {
  const { id, threadId, turnId } = request
  const now = Date.now()

  if ("draft" in request) {
    storage.sql.exec(
      `UPDATE pending_rule_proposals SET status = 'expired', settled_at = ?, draft = 'null'
        WHERE id = ? AND thread_id = ? AND turn_id = ? AND status = 'pending' AND displayed_seq IS NULL`,
      now,
      id,
      threadId,
      turnId,
    )

    return
  }

  storage.sql.exec(
    `UPDATE pending_consents
       SET status = 'expired', settled_at = ?, args_json = 'null', detail = '',
           summary = 'Permission request could not be displayed'
       WHERE id = ? AND thread_id = ? AND turn_id = ? AND status = 'pending' AND displayed_seq IS NULL`,
    now,
    id,
    threadId,
    turnId,
  )
}

/** Settles one proposal. Reports whether this call is the one that moved it. */
export function settleRuleProposal(
  storage: DurableObjectStorage,
  opts: { id: string; status: "accepted" | "declined"; now?: number },
): boolean {
  const now = opts.now ?? Date.now()
  const cursor = storage.sql.exec(
    `UPDATE pending_rule_proposals SET status = ?, settled_at = ?
      WHERE id = ? AND status = 'pending' AND expires_at > ?`,
    opts.status,
    now,
    opts.id,
    now,
  )

  return (cursor.rowsWritten ?? 0) > 0
}

/** Settled proposal record pairing the consent summary with its exact original JSON arguments. */
export interface SettledConsentRecord {
  consent: PendingConsent
  argsJson: string
}

/** Transitions open consents for a thread and returns both protocol records and original arguments. */
export function settlePendingConsentsWithArgs(
  storage: DurableObjectStorage,
  opts: {
    threadId: number
    status: "approved" | "rejected" | "expired"
    /** When set, only this consent changes; a single "yes" never approves a whole thread. */
    consentId?: string | undefined
    now?: number
  },
): SettledConsentRecord[] {
  const now = opts.now ?? Date.now()
  const targetStatuses = opts.status === "approved" ? "'pending'" : "'pending', 'approved'"
  const rows = storage.sql
    .exec(
      `SELECT id, thread_id, turn_id, tool_name, action_class, category, summary, detail,
              args_hash, args_json, status, created_at, expires_at, settled_at, displayed_seq
         FROM pending_consents
         WHERE thread_id = ? AND status IN (${targetStatuses}) AND expires_at > ?`,
      opts.threadId,
      now,
    )
    .toArray()

  const updated: SettledConsentRecord[] = []

  for (const raw of rows) {
    const row = PendingConsentRow.parse(raw)

    if (opts.consentId !== undefined && row.id !== opts.consentId) continue

    storage.sql.exec(
      "UPDATE pending_consents SET status = ?, settled_at = ? WHERE id = ?",
      opts.status,
      now,
      row.id,
    )
    updated.push({
      consent: toPendingConsent({ ...row, status: opts.status, settled_at: now }),
      argsJson: row.args_json,
    })
  }

  return updated
}

/**
 * Action classes the owner's retired per-class rules still block. Those rows are never written
 * again, but a saved Never must keep blocking until the rows are migrated, so the gate reads them.
 */
export function legacyBlockedActionClasses(storage: DurableObjectStorage): Set<string> {
  const rows = storage.sql
    .exec<{ action_class: string }>("SELECT action_class FROM rules WHERE mode = 'block'")
    .toArray()

  return new Set(rows.map((row) => row.action_class))
}

/** Action classes the owner turned on per class before standing rules; still a citable basis. */
export function legacyAllowedActionClasses(storage: DurableObjectStorage): string[] {
  return storage.sql
    .exec<{ action_class: string }>("SELECT action_class FROM rules WHERE mode = 'allow'")
    .toArray()
    .map((row) => row.action_class)
}

/** Claims a consent once; a live reply can claim it directly from its pending state. */
export function consumePendingConsent(
  storage: DurableObjectStorage,
  id: string,
  now = Date.now(),
  status: "approved" | "pending" = "approved",
): boolean {
  const cursor = storage.sql.exec(
    `UPDATE pending_consents SET status = 'consumed', settled_at = ?
      WHERE id = ? AND status = ? AND expires_at > ?`,
    now,
    id,
    status,
    now,
  )

  return (cursor.rowsWritten ?? 0) > 0
}

/** Appends a plain-English audit row describing a bot permission decision. */
interface PermissionAuditFields {
  threadId: number
  turnId: number
  toolName: string
  category: ActionCategory
  summary: string
  reason: string
  reviewer: PermissionReviewer
  createdAt?: number
}

/** An audited allow has to carry its basis, exactly like the evaluation it came from. */
export type PermissionAuditInput =
  | (PermissionAuditFields & { verdict: "allow"; basis: PermissionBasis })
  | (PermissionAuditFields & { verdict: Exclude<PermissionVerdict, "allow">; basis?: undefined })

export function recordPermissionAudit(
  storage: DurableObjectStorage,
  opts: PermissionAuditInput,
): PermissionAudit {
  const id = crypto.randomUUID()
  const createdAt = opts.createdAt ?? Date.now()

  storage.sql.exec(
    `INSERT INTO permission_audits (
      id, thread_id, turn_id, tool_name, category, summary, verdict, reason, reviewer, basis,
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    id,
    opts.threadId,
    opts.turnId,
    opts.toolName,
    opts.category,
    opts.summary,
    opts.verdict,
    opts.reason,
    opts.reviewer,
    opts.verdict === "allow" ? canonicalJson(opts.basis) : null,
    createdAt,
  )

  return {
    id,
    threadId: opts.threadId,
    turnId: opts.turnId,
    toolName: opts.toolName,
    category: opts.category,
    summary: opts.summary,
    verdict: opts.verdict,
    reason: opts.reason,
    reviewer: opts.reviewer,
    basis: opts.verdict === "allow" ? opts.basis : null,
    createdAt,
  }
}

/** Lists recent plain-English permission audits for one bot (optionally filtered to one chat). */
export function recentPermissionAudits(
  storage: DurableObjectStorage,
  opts?: { threadId?: number | undefined; limit?: number | undefined },
): PermissionAudit[] {
  const limit = Math.max(1, Math.min(opts?.limit ?? 30, MAX_AUDITS_KEPT_READ))
  const rows =
    opts?.threadId === undefined
      ? storage.sql
          .exec(
            `SELECT id, thread_id, turn_id, tool_name, category, summary, verdict, reason, reviewer, basis, created_at
               FROM permission_audits
               ORDER BY created_at DESC LIMIT ?`,
            limit,
          )
          .toArray()
      : storage.sql
          .exec(
            `SELECT id, thread_id, turn_id, tool_name, category, summary, verdict, reason, reviewer, basis, created_at
               FROM permission_audits
               WHERE thread_id = ?
               ORDER BY created_at DESC LIMIT ?`,
            opts.threadId,
            limit,
          )
          .toArray()

  return parseRows(rows, (row) => toPermissionAudit(PermissionAuditRow.parse(row)))
}
