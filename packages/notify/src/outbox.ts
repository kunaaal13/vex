import { NOTICE_TTL, PushNotice } from "./push-messages"

/** Bounded retries; an expired update never becomes a stale notification later. */
export const DELIVERY_ATTEMPTS = 3
const LEASE_MS = 60_000

/** Store an event once, before sending anything. Presence suppression is a recorded decision. */
export function enqueueNotice(
  storage: DurableObjectStorage,
  notice: PushNotice,
  endpoints: readonly string[],
  watching: boolean,
  now: number,
): boolean {
  return storage.transactionSync(() => {
    const existing = storage.sql
      .exec("SELECT 1 FROM notification_events WHERE id = ?", notice.eventId)
      .toArray()

    if (existing.length > 0) return false

    const suppressed = watching && notice.kind !== "test"

    const decision = decisionFor(suppressed, endpoints.length)

    storage.sql.exec(
      "INSERT INTO notification_events (id, notice, decision, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
      notice.eventId,
      JSON.stringify(notice),
      decision,
      now,
      now + NOTICE_TTL[notice.kind] * 1000,
    )

    if (!suppressed) {
      for (const endpoint of endpoints) {
        storage.sql.exec(
          "INSERT INTO notification_deliveries (event_id, endpoint, status, next_at) VALUES (?, ?, 'pending', ?)",
          notice.eventId,
          endpoint,
          now,
        )
      }
    }

    return true
  })
}

function decisionFor(watching: boolean, count: number): string {
  if (watching) return "app-open"

  return count === 0 ? "no-subscriptions" : "queued"
}

/** One claimed delivery. The lease allows recovery after a restart. */
export interface NoticeDelivery {
  eventId: string
  endpoint: string
  attempt: number
  notice: PushNotice
}

/** Claims up to 50 deliveries atomically. Concurrent drains cannot send the same lease. */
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
      .exec<{ event_id: string; endpoint: string; attempts: number; notice: string }>(
        `SELECT d.event_id, d.endpoint, d.attempts, e.notice FROM notification_deliveries d
       JOIN notification_events e ON e.id = d.event_id
       WHERE d.status IN ('pending', 'sending') AND d.next_at <= ? AND d.attempts < ?
       AND e.expires_at > ? ORDER BY d.next_at LIMIT 50`,
        now,
        DELIVERY_ATTEMPTS,
        now,
      )
      .toArray()

    return rows.map((row) => {
      storage.sql.exec(
        "UPDATE notification_deliveries SET status = 'sending', attempts = attempts + 1, next_at = ? WHERE event_id = ? AND endpoint = ?",
        now + LEASE_MS,
        row.event_id,
        row.endpoint,
      )

      return {
        eventId: row.event_id,
        endpoint: row.endpoint,
        attempt: row.attempts + 1,
        notice: PushNotice.parse(JSON.parse(row.notice)),
      }
    })
  })
}

/** Record each endpoint independently; successful endpoints are never part of ordinary retries. */
export function finishNotice(
  storage: DurableObjectStorage,
  delivery: NoticeDelivery,
  outcome: "sent" | "gone" | "failed" | "suppressed",
  now: number,
): void {
  const retry = outcome === "failed" && delivery.attempt < DELIVERY_ATTEMPTS

  const status = retry ? "pending" : outcome

  storage.sql.exec(
    "UPDATE notification_deliveries SET status = ?, next_at = ? WHERE event_id = ? AND endpoint = ? AND status = 'sending' AND attempts = ?",
    status,
    now + 30_000,
    delivery.eventId,
    delivery.endpoint,
    delivery.attempt,
  )
}

/** Keep dedupe identities for 60 days; expired messages and endpoint details need not live forever. */
export function pruneNotices(storage: DurableObjectStorage, now: number): void {
  storage.sql.exec(
    "DELETE FROM notification_deliveries WHERE event_id IN (SELECT id FROM notification_events WHERE created_at < ?)",
    now - 60 * 24 * 60 * 60_000,
  )
  storage.sql.exec(
    "DELETE FROM notification_events WHERE created_at < ?",
    now - 60 * 24 * 60 * 60_000,
  )
}
