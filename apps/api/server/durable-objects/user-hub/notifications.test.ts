import { afterEach, expect, test } from "bun:test"

import { deskNotice } from "@vex/core/notify/push-messages"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { dismissDeskCard, markActed, postDeskCard, snoozeDeskCard } from "@vex/server/desk/store"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { nextNoticeDue, notificationRecords } from "@vex/server/notify/outbox"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { HubNotifications } from "./notifications"

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const close of cleanups.splice(0)) close()
})

function fixture(legacy = false) {
  const { storage, close } = sqliteStorage()
  const messages: string[] = []
  const sql = <T>(
    strings: TemplateStringsArray,
    ...values: (string | number | boolean | null)[]
  ) => {
    const bindings = values.map((value) => (typeof value === "boolean" ? Number(value) : value))

    // SAFETY: this matches the row type contract of the host's tagged SQL in a local fixture.
    return storage.sql.exec(strings.join("?"), ...bindings).toArray() as T[]
  }

  cleanups.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)
  const hub = new HubNotifications({
    env: { VEX_ORIGIN: "https://example.com" },
    storage,
    sql,
    getBot: () => null,
    hasBot: () => true,
    hasConnections: () => true,
    hasOpenCard: async () => false,
    hasOpenPermissionRequest: async () => false,
    sessionCanNotify: async () => false,
    broadcast: (message) => {
      messages.push(message)
    },
    waitUntil: () => {},
    schedule: async () => {},
    listSchedules: async () => [],
    cancelSchedule: async () => {},
  })
  const posted = postDeskCard(
    storage,
    {
      botId: 1,
      threadId: 2,
      turnId: 3,
      callId: "review",
      card: {
        title: "Review the draft",
        why: "It is ready to read",
        found: "A draft",
        sources: [],
        actions: [{ label: "Review", prompt: "Review the draft" }],
      },
    },
    Date.now(),
  )

  if (posted.status !== "posted") throw new Error("Expected a Desk card")

  const card = posted.card
  const notice = deskNotice({ name: "Helper" }, card)

  if (legacy) {
    const { subject: _, ...queued } = notice

    hub.queueNotice(queued)
  } else {
    hub.queueNotice(notice)
  }

  return { storage, card, notice, hub, messages }
}

test("a queued Desk notice is suppressed if the card was dismissed", async () => {
  const { storage, card, hub, messages } = fixture()

  dismissDeskCard(storage, card.id, Date.now())
  await hub.drainNotifications()

  expect(messages).toEqual([])
  expect(notificationRecords(storage)[0]?.suppressed).toBe(1)
})

test("a pre-upgrade queued Desk notice is also suppressed after an action", async () => {
  const { storage, card, hub, messages } = fixture(true)

  expect(markActed(storage, card.id, card.actions[0]?.id ?? "missing", Date.now())).toBe(true)
  await hub.drainNotifications()

  expect(messages).toEqual([])
  expect(notificationRecords(storage)[0]?.suppressed).toBe(1)
})

test("a still-actionable Desk card sends its notice", async () => {
  const { storage, notice, hub, messages } = fixture()

  await hub.drainNotifications()

  expect(messages).toHaveLength(1)
  expect(messages[0]).toContain(notice.eventId)
  expect(notificationRecords(storage)[0]?.sent).toBe(1)
})

test("a snoozed Desk card defers its queued notice to the snooze end", async () => {
  const { storage, card, hub, messages } = fixture()
  const until = Date.now() + 60_000

  snoozeDeskCard(storage, card.id, until)
  await hub.drainNotifications()

  expect(messages).toEqual([])
  expect(notificationRecords(storage)[0]?.pending).toBe(1)
  expect(nextNoticeDue(storage, Date.now())).toBe(until)
})
