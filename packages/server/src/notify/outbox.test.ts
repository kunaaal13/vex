import { afterEach, describe, expect, test } from "bun:test"

import { Commitment } from "@vex/core/commitments/schema"
import {
  deliveryAction,
  deliveryTiming,
  drainPlan,
  LEASE_MS,
  nextDrainAt,
  NOTICE_VERSION,
  parseQuietHours,
} from "@vex/core/notify/outbox-policy"
import {
  approvalNotice,
  backgroundNotice,
  commitmentNotice,
  testNotice,
} from "@vex/core/notify/push-messages"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  claimNotices,
  deferNotice,
  enqueueNotice,
  finishNotice,
  nextNoticeDue,
  notificationRecords,
  pruneNotices,
} from "./outbox"

const cleanup: (() => void)[] = []

const bot = { id: 1, name: "Finance" }
const notice = backgroundNotice(bot, { label: "Check", threadId: 2, turnId: 3 }, "Refund received")

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)

  return storage
}

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

describe("notification outbox", () => {
  test("event retries dedupe, but new turns in same chat do not", () => {
    const storage = setup()

    expect(enqueueNotice(storage, notice, ["phone"], false, 1000)).toBe(true)
    expect(enqueueNotice(storage, notice, ["phone"], false, 1001)).toBe(false)

    const next = backgroundNotice(
      bot,
      { label: "Check", threadId: 2, turnId: 4 },
      "Refund received",
    )

    expect(next.tag).toBe(notice.tag)
    expect(enqueueNotice(storage, next, ["phone"], false, 1001)).toBe(true)
    expect(claimNotices(storage, 1001)).toHaveLength(2)
    expect(claimNotices(storage, 1002)).toHaveLength(0)
  })

  test("retry only failed endpoint; sending lease survives a fresh drain", () => {
    const storage = setup()

    enqueueNotice(storage, notice, ["phone", "laptop"], false, 1000)
    const deliveries = claimNotices(storage, 1000)
    const phone = deliveries.find((delivery) => delivery.endpoint === "phone")!
    const laptop = deliveries.find((delivery) => delivery.endpoint === "laptop")!

    finishNotice(storage, phone, "sent", 1001)
    finishNotice(storage, laptop, "failed", 1001)
    expect(claimNotices(storage, 2000)).toHaveLength(0)
    const retried = claimNotices(storage, 31_001)

    expect(retried.map((delivery) => delivery.endpoint)).toEqual(["laptop"])
    expect(retried[0]?.attempt).toBe(2)
    const recovered = claimNotices(storage, 91_001)

    expect(recovered[0]?.attempt).toBe(3)
    expect(recovered[0]?.endpoint).toBe("laptop")
    // A late response from the old lease must not overwrite its replacement.
    finishNotice(storage, laptop, "sent", 92_000)
    expect(claimNotices(storage, 151_001)).toHaveLength(0)
  })

  test("presence and no subscriptions persist decisions without pretending delivery", () => {
    const storage = setup()

    enqueueNotice(storage, notice, ["phone"], true, 1000)
    expect(claimNotices(storage, 1001)).toHaveLength(0)
    expect(enqueueNotice(storage, notice, ["phone"], false, 1002)).toBe(false)
    expect(
      storage.sql.exec<{ decision: string }>("SELECT decision FROM notification_events").one()
        .decision,
    ).toBe("app-open")
  })

  test("approval reminder is distinct but replaces the same displayed card", () => {
    const storage = setup()
    const initial = approvalNotice(bot, "connected apps", "card-1", false)
    const reminder = approvalNotice(bot, "connected apps", "card-1", true)

    expect(initial.eventId).not.toBe(reminder.eventId)
    expect(initial.tag).toBe(reminder.tag)
    enqueueNotice(storage, initial, ["phone"], false, 1000)
    enqueueNotice(storage, reminder, ["phone"], false, 2000)
    expect(claimNotices(storage, 2000)).toHaveLength(2)
  })

  test("expired messages never send, retention removes both tables", () => {
    const storage = setup()

    enqueueNotice(storage, notice, ["phone"], false, 1000)
    expect(claimNotices(storage, 121_000)).toHaveLength(0)
    pruneNotices(storage, 61 * 24 * 60 * 60_000)
    expect(storage.sql.exec("SELECT * FROM notification_events").toArray()).toHaveLength(0)
    expect(storage.sql.exec("SELECT * FROM notification_deliveries").toArray()).toHaveLength(0)
  })

  test("an unreadable stored notice is marked invalid and never blocks the others", () => {
    const storage = setup()
    const other = backgroundNotice(bot, { label: "Check", threadId: 2, turnId: 9 }, "Later")

    enqueueNotice(storage, notice, ["phone"], false, 1000)
    enqueueNotice(storage, other, ["phone"], false, 1000)
    storage.sql.exec(
      "UPDATE notification_events SET notice = '{broken' WHERE id = ?",
      notice.eventId,
    )
    storage.sql.exec(
      "UPDATE notification_events SET version = ? WHERE id = ?",
      NOTICE_VERSION + 1,
      other.eventId,
    )
    const third = backgroundNotice(bot, { label: "Check", threadId: 2, turnId: 10 }, "Third")

    enqueueNotice(storage, third, ["phone"], false, 1000)
    expect(claimNotices(storage, 1001).map((delivery) => delivery.eventId)).toEqual([third.eventId])

    const statuses = storage.sql
      .exec<{ status: string }>(
        "SELECT status FROM notification_deliveries WHERE event_id IN (?, ?)",
        notice.eventId,
        other.eventId,
      )
      .toArray()
      .map((row) => row.status)

    expect(statuses).toEqual(["invalid", "invalid"])
  })

  test("next due time follows pending work and leases, and is null when idle", () => {
    const storage = setup()

    expect(nextNoticeDue(storage, 1000)).toBeNull()
    enqueueNotice(storage, notice, ["phone"], false, 1000)
    expect(nextNoticeDue(storage, 1000)).toBe(1000)
    const [delivery] = claimNotices(storage, 1000)

    expect(nextNoticeDue(storage, 1000)).toBe(1000 + LEASE_MS)

    if (!delivery) throw new Error("Expected a claimed delivery")

    finishNotice(storage, delivery, "sent", 2000)
    expect(nextNoticeDue(storage, 2000)).toBeNull()
  })

  test("drain planning keeps one earliest alarm and retires the minute cron", () => {
    expect(nextDrainAt(null, 1000, true)).toBeNull()
    expect(nextDrainAt(1000, 1000, true)).toBe(1000 + LEASE_MS)
    expect(nextDrainAt(500, 1000, false)).toBe(1000)

    const planned = [
      { id: "cron", at: 60_000, recurring: true },
      { id: "late", at: 90_000, recurring: false },
      { id: "running", at: 900, recurring: false },
    ]

    expect(drainPlan(planned, 5000, 1000)).toEqual({ cancel: ["cron", "late"], at: 5000 })
    expect(drainPlan(planned, 95_000, 1000)).toEqual({ cancel: ["cron"], at: null })
    expect(drainPlan(planned, null, 1000)).toEqual({ cancel: ["cron", "late"], at: null })
  })

  test("presence suppresses all but the test; a missing subscription is gone", () => {
    expect(deliveryAction({ watching: true, kind: "update", subscribed: true })).toBe("suppressed")
    expect(deliveryAction({ watching: true, kind: "test", subscribed: true })).toBe("send")
    expect(deliveryAction({ watching: false, kind: "update", subscribed: false })).toBe("gone")
  })

  test("test notices are distinct events; commitment notices deep-link and outlive two minutes", () => {
    expect(testNotice("first-check").eventId).not.toBe(testNotice("second-check").eventId)

    const item = Commitment.parse({
      id: "6f1c1f9e-4a8e-4bde-9c1d-0d2d3f4a5b6c",
      botId: 1,
      threadId: 2,
      title: "Refund #482",
      condition: "Money received",
      status: "resolved" as const,
      waitingOn: "external" as const,
      note: "x".repeat(300),
      evidence: "Bank #91",
      revision: 4,
      createdAt: 1,
      updatedAt: 2,
    })

    const resolved = commitmentNotice(bot, item)

    expect(resolved.kind).toBe("outcome")
    expect(resolved.url).toBe(`/inbox?filter=commitments&commitment=${item.id}&closed=true`)
    expect(resolved.body).toHaveLength(160)
    expect(resolved.body.endsWith("…")).toBe(true)
    const needs = commitmentNotice(bot, { ...item, status: "open", waitingOn: "user" })

    expect(needs.kind).toBe("needs-you")
    expect(needs.url).toBe(`/inbox?filter=commitments&commitment=${item.id}`)
  })
})

describe("quiet hours", () => {
  const settings = { timezone: "UTC", quietHours: { start: "22:00", end: "08:00" } }
  const night = Date.UTC(2026, 10, 11, 23, 0)
  const morning = Date.UTC(2026, 10, 12, 8, 0)

  test("alerts wait for the morning, updates are not sent, the test goes now", () => {
    const card = approvalNotice(bot, "send email", "c1", false)

    expect(deliveryTiming(card.kind, night, settings)).toEqual({ at: morning, drop: false })
    expect(deliveryTiming(notice.kind, night, settings)).toEqual({ at: night, drop: true })
    expect(deliveryTiming("test", night, settings)).toEqual({ at: night, drop: false })
    expect(deliveryTiming(card.kind, morning, settings)).toEqual({ at: morning, drop: false })
    expect(deliveryTiming(card.kind, night, null)).toEqual({ at: night, drop: false })
  })

  test("a snoozed commitment's alert waits for the snooze, then for quiet hours", () => {
    const noon = Date.UTC(2026, 10, 11, 12, 0)
    const evening = Date.UTC(2026, 10, 11, 18, 0)

    expect(deliveryTiming("needs-you", noon, settings, { notBefore: evening })).toEqual({
      at: evening,
      drop: false,
    })
    expect(deliveryTiming("needs-you", noon, settings, { notBefore: night })).toEqual({
      at: morning,
      drop: false,
    })
    expect(deliveryTiming("needs-you", evening, settings, { notBefore: noon })).toEqual({
      at: evening,
      drop: false,
    })
  })

  test("a commitment's own quiet hours hold its alerts on top of the user's", () => {
    const evening = Date.UTC(2026, 10, 11, 18, 0)
    const workday = { quietHours: { start: "17:00", end: "22:30" }, timezone: "UTC" }
    const chained = Date.UTC(2026, 10, 12, 8, 0)

    // 18:00 falls in the commitment's window; it ends at 22:30, inside the user's until 08:00.
    expect(deliveryTiming("needs-you", evening, settings, { quiet: workday })).toEqual({
      at: chained,
      drop: false,
    })
    expect(deliveryTiming("update", evening, null, { quiet: workday })).toEqual({
      at: evening,
      drop: true,
    })
    expect(
      deliveryTiming("needs-you", evening, null, { quiet: { ...workday, quietHours: null } }),
    ).toEqual({ at: evening, drop: false })
  })

  test("a deferred alert is held until quiet hours end and lives from then", () => {
    const storage = setup()
    const card = approvalNotice(bot, "send email", "c1", false)

    enqueueNotice(storage, card, ["a"], false, night, deliveryTiming(card.kind, night, settings))

    expect(claimNotices(storage, night + 60_000)).toEqual([])
    expect(claimNotices(storage, morning)).toHaveLength(1)
    expect(notificationRecords(storage)[0]?.decision).toBe("deferred")
  })

  test("a plain update during quiet hours is recorded and never sent", () => {
    const storage = setup()

    enqueueNotice(
      storage,
      notice,
      ["a"],
      false,
      night,
      deliveryTiming(notice.kind, night, settings),
    )

    expect(nextNoticeDue(storage, night)).toBeNull()
    expect(notificationRecords(storage)[0]).toMatchObject({ decision: "quiet", pending: 0 })
  })

  test("a claimed delivery put back keeps its attempt", () => {
    const storage = setup()
    const card = approvalNotice(bot, "send email", "c2", false)

    enqueueNotice(storage, card, ["a"], false, night)

    const [claimed] = claimNotices(storage, night)

    if (!claimed) throw new Error("nothing claimed")

    deferNotice(storage, claimed, morning)

    const [again] = claimNotices(storage, morning)

    expect(again?.attempt).toBe(1)
  })

  test("stored quiet hours parse, junk does not", () => {
    expect(parseQuietHours('{"start":"22:00","end":"08:00"}')).toEqual({
      start: "22:00",
      end: "08:00",
    })
    expect(parseQuietHours("nope")).toBeNull()
    expect(parseQuietHours(null)).toBeNull()
  })
})

/** Records every query `storage.sql.exec` runs, so a test can read its query plan. */
function recordQueries(storage: DurableObjectStorage): string[] {
  const queries: string[] = []
  const exec = storage.sql.exec.bind(storage.sql)

  storage.sql.exec = <T extends Record<string, SqlStorageValue>>(
    query: string,
    ...bindings: SqlStorageValue[]
  ) => {
    queries.push(query)

    return exec<T>(query, ...bindings)
  }

  return queries
}

/** A background notice for its own turn, so each is a separate event. */
const turnNotice = (turnId: number) =>
  backgroundNotice(bot, { label: "Check", threadId: 2, turnId }, "Done")

describe("notification history", () => {
  test("lists the newest 50 events with their delivery counts", () => {
    const storage = setup()

    enqueueNotice(storage, turnNotice(60), ["phone", "laptop"], false, 60_000)

    for (const delivery of claimNotices(storage, 60_000)) {
      finishNotice(storage, delivery, delivery.endpoint === "phone" ? "sent" : "gone", 60_000)
    }

    enqueueNotice(storage, turnNotice(59), ["phone", "laptop"], false, 59_000)
    enqueueNotice(storage, turnNotice(1), ["phone"], false, 1000)

    for (let turn = 2; turn <= 58; turn++) {
      enqueueNotice(storage, turnNotice(turn), [], false, turn * 1000)
    }

    const records = notificationRecords(storage)

    expect(records.map((record) => record.at)).toEqual(
      Array.from({ length: 50 }, (_, index) => (60 - index) * 1000),
    )
    expect(records[0]).toMatchObject({ sent: 1, failed: 1, pending: 0, suppressed: 0 })
    expect(records[1]).toMatchObject({ sent: 0, failed: 0, pending: 2, suppressed: 0 })
    expect(records[2]).toMatchObject({ sent: 0, failed: 0, pending: 0, suppressed: 0 })
  })

  test("reads the newest events through the created_at index, not every retained event", () => {
    const storage = setup()
    const queries = recordQueries(storage)

    notificationRecords(storage)

    const [query] = queries

    if (!query) throw new Error("notificationRecords ran no query")

    const plan = storage.sql
      .exec<{ detail: string }>(`EXPLAIN QUERY PLAN ${query}`)
      .toArray()
      .map((row) => row.detail)

    expect(plan).toContain("SCAN notification_events USING INDEX notification_created")
  })
})
