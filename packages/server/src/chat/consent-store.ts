import {
  type ActionCategory,
  type PendingConsent,
  type PendingRuleProposal,
  type PermissionAudit,
  PermissionBasis,
  type PermissionReviewer,
  type PermissionVerdict,
  StandingRuleDraft,
} from "@vex/core/protocol/permissions"
import { canonicalJson } from "@vex/core/rules/context"
import {
  PendingConsentRow,
  PendingRuleProposalRow,
  PermissionAuditRow,
} from "@vex/server/database/bot-agent"
import type { z } from "zod"

import { storedJson } from "./rows"

/**
 * A BotAgent's permission conversation: consents waiting for the person's yes, standing-allow
 * proposals, the audit of every verdict, and the retired per-class rules. List reads skip a row
 * this version cannot read; settled rows are pruned as new ones are written.
 */

/** Default window (30 minutes) during which a conversational confirmation remains valid. */
export const DEFAULT_CONSENT_TTL_MS = 30 * 60 * 1000

const MAX_AUDITS_KEPT_READ = 100

/** How long a settled consent or rule proposal is kept after it settled. */
export const SETTLED_ASK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

/** How long an audit row is kept, and the most one bot keeps. */
export const AUDIT_RETENTION_MS = 90 * 24 * 60 * 60 * 1000

export const MAX_AUDITS_KEPT = 1000

/** Rows through `schema`, leaving out any this version cannot read. */
function readableRows<T>(
  raw: readonly Record<string, SqlStorageValue>[],
  schema: z.ZodType<T>,
): T[] {
  return raw.flatMap((row) => {
    const parsed = schema.safeParse(row)

    return parsed.success ? [parsed.data] : []
  })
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
    basis: row.basis ? storedJson(PermissionBasis, row.basis) : null,
    createdAt: row.created_at,
  }
}

/** A proposal row, or null when its draft no longer reads (it can then never be accepted). */
function toRuleProposal(row: PendingRuleProposalRow): PendingRuleProposal | null {
  const draft = storedJson(StandingRuleDraft, row.draft)

  if (!draft) return null

  return {
    id: row.id,
    threadId: row.thread_id,
    turnId: row.turn_id,
    botId: row.bot_id,
    draft,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    status: row.status,
    displayedSeq: row.displayed_seq,
  }
}

/**
 * Marks any expired pending or approved consents as `expired` across a BotAgent. A settled
 * consent's arguments are never read again, so they go with it.
 */
export function expireStaleConsents(storage: DurableObjectStorage, now = Date.now()): number {
  const cursor = storage.sql.exec(
    `UPDATE pending_consents
       SET status = 'expired', settled_at = ?, args_json = 'null'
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

  return readableRows(rows, PendingConsentRow).map(toPendingConsent)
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

  return readableRows(rows, PendingConsentRow).map(toPendingConsent)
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

  pruneSettledAsks(storage, now)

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

  const readable = existingRaw ? PendingConsentRow.safeParse(existingRaw) : null

  if (readable?.success) {
    const existing = readable.data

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
 * Deletes consents and rule proposals settled more than `SETTLED_ASK_RETENTION_MS` ago; runs as
 * new asks are saved, so the tables never grow past a month of asks.
 */
export function pruneSettledAsks(storage: DurableObjectStorage, now = Date.now()): void {
  const before = now - SETTLED_ASK_RETENTION_MS

  storage.sql.exec(
    `DELETE FROM pending_consents
      WHERE status NOT IN ('pending', 'approved') AND settled_at IS NOT NULL AND settled_at < ?`,
    before,
  )
  storage.sql.exec(
    `DELETE FROM pending_rule_proposals
      WHERE status != 'pending' AND settled_at IS NOT NULL AND settled_at < ?`,
    before,
  )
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

  pruneSettledAsks(storage, now)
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

  return readableRows(rows, PendingRuleProposalRow).flatMap((row) => toRuleProposal(row) ?? [])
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

  for (const row of readableRows(rows, PendingConsentRow)) {
    if (opts.consentId !== undefined && row.id !== opts.consentId) continue

    // Only an approval runs the call later; any other ending never reads its arguments again.
    storage.sql.exec(
      `UPDATE pending_consents SET status = ?, settled_at = ?,
         args_json = CASE WHEN ? = 'approved' THEN args_json ELSE 'null' END
       WHERE id = ?`,
      opts.status,
      now,
      opts.status,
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
    `UPDATE pending_consents SET status = 'consumed', settled_at = ?, args_json = 'null'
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
  // Kept for `AUDIT_RETENTION_MS`, and never more than `MAX_AUDITS_KEPT` rows for the bot.
  storage.sql.exec(
    `DELETE FROM permission_audits WHERE created_at < ? OR id IN (
       SELECT id FROM permission_audits ORDER BY created_at DESC, id LIMIT -1 OFFSET ?)`,
    createdAt - AUDIT_RETENTION_MS,
    MAX_AUDITS_KEPT,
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

  return readableRows(rows, PermissionAuditRow).map(toPermissionAudit)
}
