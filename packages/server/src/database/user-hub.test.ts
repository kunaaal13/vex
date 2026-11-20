import { afterEach, describe, expect, test } from "bun:test"

import { dueChecks } from "@vex/server/commitments/check-store"
import { createCommitment } from "@vex/server/commitments/store"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"
import { z } from "zod"

import { NEXT_BOT_ID, NEXT_ROOM_ID, USER_HUB_MIGRATIONS } from "./user-hub"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const IdRow = z.object({ id: z.int() })
const HOUR = 60 * 60_000

function migrated(migrations = USER_HUB_MIGRATIONS) {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, migrations)

  return storage
}

/** A bot inserted the way the UserHub inserts one. */
function addBot(storage: DurableObjectStorage, name: string): number {
  const row = storage.sql
    .exec(
      `INSERT INTO bots (id, name, role, avatar, engine_id, model, created_at)
      VALUES (${NEXT_BOT_ID}, ?, '', 'orb', 'workers-ai', 'default', 0) RETURNING id`,
      name,
    )
    .one()

  return IdRow.parse(row).id
}

/** A room inserted the way the UserHub inserts one. */
function addRoom(storage: DurableObjectStorage, name: string): number {
  const row = storage.sql
    .exec(
      `INSERT INTO rooms (id, name, created_at) VALUES (${NEXT_ROOM_ID}, ?, 0) RETURNING id`,
      name,
    )
    .one()

  return IdRow.parse(row).id
}

function botExists(storage: DurableObjectStorage) {
  return (botId: number) =>
    storage.sql.exec("SELECT id FROM bots WHERE id = ?", botId).toArray().length > 0
}

describe("bot and room ids", () => {
  test("a deleted bot's id is never handed to the next bot", () => {
    const storage = migrated()

    addBot(storage, "Ada")

    const deleted = addBot(storage, "Bea")

    storage.sql.exec("DELETE FROM bots WHERE id = ?", deleted)

    expect(addBot(storage, "Cy")).toBe(deleted + 1)
  })

  test("a replacement bot does not take over a deleted bot's commitments", () => {
    const storage = migrated()

    addBot(storage, "Ada")

    const deleted = addBot(storage, "Bea")

    createCommitment(
      storage,
      {
        title: "Refund #482",
        condition: "Money received",
        waitingOn: "external",
        checkPrompt: "Look at the bank statement",
        schedule: { kind: "every", hours: 1 },
        timezone: "UTC",
      },
      { botId: deleted, threadId: 1, turnId: 1, callId: "create" },
      0,
    )
    storage.sql.exec("DELETE FROM bots WHERE id = ?", deleted)

    const replacement = addBot(storage, "Cy")

    expect(replacement).not.toBe(deleted)
    expect(dueChecks(storage, 10 * HOUR, botExists(storage))).toEqual([])
  })

  test("a deleted room's id is never handed to the next room", () => {
    const storage = migrated()

    addRoom(storage, "Launch")

    const deleted = addRoom(storage, "Standup")

    storage.sql.exec("DELETE FROM rooms WHERE id = ?", deleted)

    expect(addRoom(storage, "Standup")).toBe(deleted + 1)
  })

  test("an insert that would reuse an id is refused", () => {
    const storage = migrated()
    const deleted = addBot(storage, "Ada")
    const room = addRoom(storage, "Launch")

    storage.sql.exec("DELETE FROM bots WHERE id = ?", deleted)
    storage.sql.exec("DELETE FROM rooms WHERE id = ?", room)

    expect(() =>
      storage.sql.exec(
        "INSERT INTO bots (name, role, avatar, engine_id, model, created_at) VALUES ('Bea', '', 'orb', 'workers-ai', 'default', 0)",
      ),
    ).toThrow("Bot ids are never reused")
    expect(() =>
      storage.sql.exec(
        "INSERT INTO bots (id, name, role, avatar, engine_id, model, created_at) VALUES (?, 'Bea', '', 'orb', 'workers-ai', 'default', 0)",
        deleted,
      ),
    ).toThrow("Bot ids are never reused")
    expect(() =>
      storage.sql.exec("INSERT INTO rooms (name, created_at) VALUES ('Standup', 0)"),
    ).toThrow("Room ids are never reused")
  })

  test("the migration starts past ids that only surviving rows still name", () => {
    const highWater = USER_HUB_MIGRATIONS.findIndex((ddl) =>
      ddl.includes("CREATE TABLE id_high_water"),
    )
    const storage = migrated(USER_HUB_MIGRATIONS.slice(0, highWater))

    storage.sql.exec(
      "INSERT INTO bots (id, name, role, avatar, engine_id, model, created_at) VALUES (1, 'Ada', '', 'orb', 'workers-ai', 'default', 0)",
    )
    // Bot 7 was deleted before the migration; a commitment is all that remains of it.
    storage.sql.exec(
      "INSERT INTO commitments (id, bot_id, updated_at, snapshot) VALUES ('c1', 7, 0, '{}')",
    )
    storage.sql.exec("INSERT INTO rooms (id, name, created_at) VALUES (3, 'Launch', 0)")
    applyMigrations(storage, USER_HUB_MIGRATIONS)

    expect(addBot(storage, "Bea")).toBe(8)
    expect(addRoom(storage, "Standup")).toBe(4)
  })
})
