import {
  DELIVERY_ATTEMPTS,
  type DeliveryOutcome,
  type DeliveryTiming,
  enqueueDecision,
  LEASE_MS,
  NOTICE_RETENTION_MS,
  NOTICE_VERSION,
  readStoredNotice,
  RETRY_DELAY_MS,
  statusAfter,
} from "@vex/core/notify/outbox-policy"
import { NOTICE_TTL, type PushNotice } from "@vex/core/notify/push-messages"
import { NotificationRecord } from "@vex/core/notify/schema"

/**
 * Store an event once, before sending anything. Presence suppression and quiet hours are recorded
 * decisions; `timing` (from `deliveryTiming`) holds a delivery until quiet hours end, and the
 * notice's lifetime starts then.
 */
export function enqueueNotice(
  storage: DurableObjectStorage,
  notice: PushNotice,
  endpoints: readonly string[],
  watching: boolean,
  now: number,
  timing: DeliveryTiming = { at: now, drop: false },
): boolean {
  return storage.transactionSync(() => {
    const existing = storage.sql
      .exec("SELECT 1 FROM notification_events WHERE id = ?", notice.eventId)
      .toArray()

    if (existing.length > 0) return false

    const { decision, deliver } = enqueueDecision(
      watching,
      notice.kind,
      endpoints.length,
      timing,
      now,
    )

    storage.sql.exec(
      "INSERT INTO notification_events (id, notice, version, decision, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)",
      notice.eventId,
      JSON.stringify(notice),
      NOTICE_VERSION,
      decision,
      now,
      timing.at + NOTICE_TTL[notice.kind] * 1000,
    )

    if (!deliver) return true

    for (const endpoint of endpoints) {
      storage.sql.exec(
        "INSERT INTO notification_deliveries (event_id, endpoint, status, next_at) VALUES (?, ?, 'pending', ?)",
        notice.eventId,
        endpoint,
        timing.at,
      )
    }

    return true
  })
}

/** One claimed delivery. The lease allows recovery after a restart. */
export interface NoticeDelivery {
  eventId: string
  endpoint: string
  attempt: number
  expiresAt: number
  notice: PushNotice
}

/**
 * Claims up to 50 deliveries atomically. Concurrent drains cannot send the same lease. A stored
 * notice that no longer parses is marked `invalid` and skipped, so it cannot block the rest.
 */
export function claimNotices(storage: DurableObjectStorage, now: number): NoticeDelivery[] {
  return storage.transactionSync(() => {
    storage.sql.exec(
      "UPDATE notification_deliveries SET status = 'expired' WHERE status IN ('pending', 'sending') AND event_id IN (SELECT id FROM notification_events WHERE expires_at <= ?)",
      now,
    )
    storage.sql.exec(
      "UPDATE notification_deliveries SET status = 'failed' WHERE status IN ('pending', 'sending') AND attempts >= ? AND next_at <= ?",
      DELIVERY_ATTEMPTS,
      now,
    )

    const rows = storage.sql
      .exec<{
        event_id: string
        endpoint: string
        attempts: number
        notice: string
        version: number
        expires_at: number
      }>(
        `SELECT d.event_id, d.endpoint, d.attempts, e.notice, e.version, e.expires_at
       FROM notification_deliveries d
       JOIN notification_events e ON e.id = d.event_id
       WHERE d.status IN ('pending', 'sending') AND d.next_at <= ? AND d.attempts < ?
       AND e.expires_at > ? ORDER BY d.next_at LIMIT 50`,
        now,
        DELIVERY_ATTEMPTS,
        now,
      )
      .toArray()

    return rows.flatMap((row) => {
      const notice = readStoredNotice(row.notice, row.version)

      if (!notice) {
        storage.sql.exec(
          "UPDATE notification_deliveries SET status = 'invalid' WHERE event_id = ? AND endpoint = ?",
          row.event_id,
          row.endpoint,
        )

        return []
      }

      storage.sql.exec(
        "UPDATE notification_deliveries SET status = 'sending', attempts = attempts + 1, next_at = ? WHERE event_id = ? AND endpoint = ?",
        now + LEASE_MS,
        row.event_id,
        row.endpoint,
      )

      return [
        {
          eventId: row.event_id,
          endpoint: row.endpoint,
          attempt: row.attempts + 1,
          expiresAt: row.expires_at,
          notice,
        },
      ]
    })
  })
}

/** Record each endpoint independently; successful endpoints are never part of ordinary retries. */
export function finishNotice(
  storage: DurableObjectStorage,
  delivery: NoticeDelivery,
  outcome: DeliveryOutcome,
  now: number,
): void {
  storage.sql.exec(
    "UPDATE notification_deliveries SET status = ?, next_at = ? WHERE event_id = ? AND endpoint = ? AND status = 'sending' AND attempts = ?",
    statusAfter(outcome, delivery.attempt),
    now + RETRY_DELAY_MS,
    delivery.eventId,
    delivery.endpoint,
    delivery.attempt,
  )
}

/**
 * Puts a claimed delivery back until `until` (quiet hours began after it was queued), without
 * spending a send attempt, and keeps the notice alive until then.
 */
export function deferNotice(
  storage: DurableObjectStorage,
  delivery: NoticeDelivery,
  until: number,
): void {
  storage.transactionSync(() => {
    storage.sql.exec(
      `UPDATE notification_deliveries SET status = 'pending', attempts = attempts - 1, next_at = ?
        WHERE event_id = ? AND endpoint = ? AND status = 'sending' AND attempts = ?`,
      until,
      delivery.eventId,
      delivery.endpoint,
      delivery.attempt,
    )
    storage.sql.exec(
      "UPDATE notification_events SET decision = 'deferred', expires_at = MAX(expires_at, ?) WHERE id = ?",
      until + NOTICE_TTL[delivery.notice.kind] * 1000,
      delivery.eventId,
    )
  })
}

/** The newest notifications and what happened to each, for Settings; no endpoints or keys. */
export function notificationRecords(storage: DurableObjectStorage): NotificationRecord[] {
  // Take the newest 50 events through their created_at index first, then count only their
  // deliveries, instead of aggregating every retained event.
  const rows = storage.sql
    .exec<{
      id: string
      notice: string
      version: number
      decision: string
      created_at: number
      sent: number
      pending: number
      failed: number
      suppressed: number
    }>(
      `SELECT e.id, e.notice, e.version, e.decision, e.created_at,
        COALESCE(SUM(d.status = 'sent'), 0) AS sent,
        COALESCE(SUM(d.status IN ('pending', 'sending')), 0) AS pending,
        COALESCE(SUM(d.status IN ('failed', 'gone', 'expired', 'invalid')), 0) AS failed,
        COALESCE(SUM(d.status = 'suppressed'), 0) AS suppressed
        FROM (SELECT * FROM notification_events ORDER BY created_at DESC LIMIT 50) e
        LEFT JOIN notification_deliveries d ON d.event_id = e.id
        GROUP BY e.id ORDER BY e.created_at DESC`,
    )
    .toArray()

  return rows.flatMap((row) => {
    const notice = readStoredNotice(row.notice, row.version)

    if (!notice) return []

    return [
      NotificationRecord.parse({
        id: row.id,
        title: notice.title,
        kind: notice.kind,
        at: row.created_at,
        decision: row.decision,
        sent: row.sent,
        pending: row.pending,
        failed: row.failed,
        suppressed: row.suppressed,
      }),
    ]
  })
}

/** When the earliest unfinished delivery (pending, or a lease to recover) is due; `null` if none. */
export function nextNoticeDue(storage: DurableObjectStorage, now: number): number | null {
  const row = storage.sql
    .exec<{ due: number | null }>(
      `SELECT MIN(d.next_at) AS due FROM notification_deliveries d
       JOIN notification_events e ON e.id = d.event_id
       WHERE d.status IN ('pending', 'sending') AND e.expires_at > ?`,
      now,
    )
    .one()

  return row.due
}

/** A notice's delivery count: how many rows were sent, out of all of them. */
export interface NoticeSummary {
  sent: number
  total: number
}

/** How many of an event's deliveries the push service accepted, out of how many endpoints. */
export function noticeSummary(storage: DurableObjectStorage, eventId: string): NoticeSummary {
  const rows = storage.sql
    .exec<{
      status: string
    }>("SELECT status FROM notification_deliveries WHERE event_id = ?", eventId)
    .toArray()

  return { sent: rows.filter((row) => row.status === "sent").length, total: rows.length }
}

/** Keep dedupe identities for 60 days; expired messages and endpoint details need not live forever. */
export function pruneNotices(storage: DurableObjectStorage, now: number): void {
  storage.transactionSync(() => {
    storage.sql.exec(
      "DELETE FROM notification_deliveries WHERE event_id IN (SELECT id FROM notification_events WHERE created_at < ?)",
      now - NOTICE_RETENTION_MS,
    )
    storage.sql.exec(
      "DELETE FROM notification_events WHERE created_at < ?",
      now - NOTICE_RETENTION_MS,
    )
  })
}
