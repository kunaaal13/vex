import { afterEach, expect, test } from "bun:test"

import { deskNotice, type PushNotice, roomNotice } from "@vex/core/notify/push-messages"
import { NotificationMessage } from "@vex/core/notify/schema"
import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { dismissDeskCard, markActed, postDeskCard, snoozeDeskCard } from "@vex/server/desk/store"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { nextNoticeDue, notificationRecords } from "@vex/server/notify/outbox"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { HubNotifications } from "./notifications"
import { UserHubRooms } from "./rooms"

const cleanups: (() => void)[] = []

afterEach(() => {
  for (const close of cleanups.splice(0)) close()
})

function fixture(legacy = false, hasConnections = () => true) {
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
  const rooms = new UserHubRooms({ storage, sql, destroyRoom: async () => {} })
  const hub = new HubNotifications({
    env: { VEX_ORIGIN: "https://example.com" },
    storage,
    sql,
    getBot: () => null,
    hasBot: () => true,
    hasRoom: (id) => rooms.hasRoom(id),
    hasConnections,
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

  return { storage, card, notice, hub, messages, rooms }
}

test("a room reply retry is suppressed only for a recognized notice of a deleted room", async () => {
  let connected = false
  const { storage, notice: desk, hub, messages, rooms } = fixture(false, () => connected)

  storage.sql.exec(
    `INSERT INTO bots (id, name, role, avatar, engine_id, model, created_at)
     VALUES (1, 'Fixture Bot', '', 'orb', 'openai', '', 0)`,
  )

  const removed = rooms.createRoom({ name: "Removed fixture room", botIds: [1] })
  const current = rooms.createRoom({ name: "Current fixture room", botIds: [1] })
  const deletedNotice = roomNotice(
    removed,
    [{ name: "Fixture Bot", text: "Do not deliver this fixture preview" }],
    "fixture-removed",
  )
  const currentNotice = roomNotice(
    current,
    [{ name: "Fixture Bot", text: "Current fixture preview" }],
    "fixture-current",
  )
  const similar = { ...deletedNotice, title: "Fixture update", body: "An unrelated fixture update" }
  const prefix = `room:${removed.id}:`
  const lookalikes: PushNotice[] = [
    { ...similar, eventId: "fixture:unrelated" },
    { ...similar, eventId: prefix },
    { ...similar, eventId: `${prefix}tag`, tag: "fixture-unrelated" },
    { ...similar, eventId: `${prefix}url`, url: `${similar.url}/settings` },
    { ...similar, eventId: `${prefix}kind`, kind: "outcome" },
    { ...similar, eventId: `${prefix}subject`, subject: { kind: "chat", botId: 1, threadId: 2 } },
    {
      ...similar,
      eventId: "room:9007199254740992:fixture",
      url: "/rooms/9007199254740992",
      tag: "room-9007199254740992",
    },
  ]

  for (const queued of [deletedNotice, currentNotice, ...lookalikes]) hub.queueNotice(queued)

  await hub.drainNotifications()

  expect(messages).toEqual([])
  expect(notificationRecords(storage).find(({ id }) => id === deletedNotice.eventId)).toMatchObject(
    {
      pending: 1,
      suppressed: 0,
    },
  )

  await rooms.deleteRoom({ roomId: removed.id })
  connected = true
  storage.sql.exec(
    "UPDATE notification_deliveries SET next_at = ? WHERE status = 'pending'",
    Date.now(),
  )
  await hub.drainNotifications()

  const delivered = NotificationMessage.array().parse(
    messages.map((message) => JSON.parse(message)),
  )

  expect(delivered.map(({ eventId }) => eventId).toSorted()).toEqual(
    [desk, currentNotice, ...lookalikes].map(({ eventId }) => eventId).toSorted(),
  )
  expect(delivered.find(({ eventId }) => eventId === currentNotice.eventId)).toMatchObject({
    body: currentNotice.body,
    url: currentNotice.url,
    tag: currentNotice.tag,
  })
  expect(delivered.map(({ body }) => body)).not.toContain(deletedNotice.body)
  expect(notificationRecords(storage).find(({ id }) => id === deletedNotice.eventId)).toMatchObject(
    {
      pending: 0,
      sent: 0,
      suppressed: 1,
    },
  )
})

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
