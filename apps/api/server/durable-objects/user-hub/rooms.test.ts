import { afterEach, expect, test } from "bun:test"

import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"
import type { Agent } from "agents"

import { UserHubRooms } from "./rooms"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

/** Rooms over real SQLite, counting the queries `sql` runs. */
function setup() {
  const { storage, close } = sqliteStorage()
  const queries: string[] = []

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)

  const sql: Agent<Env>["sql"] = <T>(
    strings: TemplateStringsArray,
    ...values: (string | number | boolean | null)[]
  ): T[] => {
    const query = strings.join("?")
    const bindings = values.map((value) => {
      if (value === true) return 1

      if (value === false) return 0

      return value
    })

    queries.push(query)

    return storage.sql.exec<T & Record<string, SqlStorageValue>>(query, ...bindings).toArray()
  }

  for (const id of [1, 2, 3]) {
    storage.sql.exec(
      `INSERT INTO bots (id, name, role, avatar, engine_id, model, created_at)
        VALUES (?, ?, '', 'orb', 'workers-ai', 'default', 0)`,
      id,
      `Bot ${id}`,
    )
  }

  const rooms = new UserHubRooms({ storage, sql, destroyRoom: async () => {} })

  return { rooms, queries, storage }
}

test("listing rooms reads memberships once, keeping member order and empty rooms", () => {
  const { rooms, queries } = setup()
  const launch = rooms.createRoom({ name: "Launch", botIds: [3, 1] })
  const empty = rooms.createRoom({ name: "Quiet", botIds: [] })
  const standup = rooms.createRoom({ name: "Standup", botIds: [2, 3, 1] })

  queries.length = 0

  expect(rooms.listRooms()).toEqual([
    { id: launch.id, name: "Launch", botIds: [3, 1], createdAt: launch.createdAt },
    { id: empty.id, name: "Quiet", botIds: [], createdAt: empty.createdAt },
    { id: standup.id, name: "Standup", botIds: [2, 3, 1], createdAt: standup.createdAt },
  ])
  expect(queries).toHaveLength(2)
})

test("a room made after one is deleted never takes the deleted room's id", async () => {
  const { rooms } = setup()

  rooms.createRoom({ name: "Launch", botIds: [1] })

  const deleted = rooms.createRoom({ name: "Standup", botIds: [2] })

  await rooms.deleteRoom({ roomId: deleted.id })

  const replacement = rooms.createRoom({ name: "Standup", botIds: [2] })

  expect(replacement.id).not.toBe(deleted.id)
  expect(rooms.getRoom(deleted.id)).toBeNull()
})

test("a failed roster change preserves the old name and complete member order", () => {
  const { rooms, storage } = setup()
  const original = rooms.createRoom({ name: "Original", botIds: [3, 1] })
  const update = { roomId: original.id, name: "New name", botIds: [1, 2, 3] }

  storage.sql.exec(
    "CREATE TRIGGER reject_member BEFORE INSERT ON room_members WHEN NEW.bot_id = 2 BEGIN SELECT RAISE(ABORT, 'member write unavailable'); END",
  )
  expect(() => rooms.updateRoom(update)).toThrow("member write unavailable")
  expect(rooms.getRoom(original.id)).toEqual(original)

  storage.sql.exec("DROP TRIGGER reject_member")
  expect(rooms.updateRoom(update)).toEqual({
    ...original,
    name: update.name,
    botIds: update.botIds,
  })
})

test("failed room creation does not leave a room or partial roster behind", () => {
  const { rooms, storage } = setup()

  storage.sql.exec(
    "CREATE TRIGGER reject_member BEFORE INSERT ON room_members WHEN NEW.bot_id = 2 BEGIN SELECT RAISE(ABORT, 'member write unavailable'); END",
  )
  expect(() => rooms.createRoom({ name: "New room", botIds: [1, 2] })).toThrow(
    "member write unavailable",
  )
  expect(rooms.listRooms()).toEqual([])
  expect(storage.sql.exec("SELECT room_id FROM room_members").toArray()).toEqual([])
})
