import { afterEach, describe, expect, test } from "bun:test"

import { applyMigrations } from "../packages/database/src/durable-migrations"
import { USER_HUB_MIGRATIONS } from "../packages/database/src/user-hub"
import {
  claimNotices,
  enqueueNotice,
  finishNotice,
  pruneNotices,
} from "../packages/notify/src/outbox"
import { approvalNotice, backgroundNotice } from "../packages/notify/src/push-messages"
import { sqliteStorage } from "./sqlite-storage"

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
})
