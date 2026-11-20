import { afterEach, describe, expect, test } from "bun:test"

import { FIRST_CONTEXT, unseenBy } from "@vex/core/rooms/room-turns"
import { ROOM_AGENT_MIGRATIONS } from "@vex/server/database/room-agent"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import {
  latestRoomMessages,
  memberContext,
  roomAttachmentIds,
  RoomMessageRow,
  toRoomMessage,
} from "./room-log"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const ADA = 1
const BEA = 2

/** One message to log: who wrote it (null: the user) and whether it failed. */
interface Line {
  botId: number | null
  failed?: boolean
}

/** A room log over real SQLite that counts the message rows each read returns. */
function room(lines: readonly Line[]) {
  const { storage, close } = sqliteStorage()
  const exec = storage.sql.exec.bind(storage.sql)
  const reads = { rows: 0 }

  cleanup.push(close)
  applyMigrations(storage, ROOM_AGENT_MIGRATIONS)

  for (const [index, line] of lines.entries()) {
    storage.sql.exec(
      `INSERT INTO messages (bot_id, name, text, at, failed, attachments, views)
        VALUES (?, ?, ?, ?, ?, ?, NULL)`,
      line.botId,
      line.botId === null ? "User" : `Bot ${line.botId}`,
      `message ${index + 1}`,
      index,
      line.failed ? 1 : 0,
      index % 5 === 0 ? JSON.stringify([]) : null,
    )
  }

  storage.sql.exec = <T extends Record<string, SqlStorageValue>>(
    query: string,
    ...bindings: SqlStorageValue[]
  ): SqlStorageCursor<T> => {
    const cursor = exec<T>(query, ...bindings)

    // The cursor is single use: count without consuming it, or every read here comes back empty.
    reads.rows += cursor.rowsRead

    return cursor
  }

  return { storage, reads }
}

/** The whole log, oldest first: what the RoomAgent read before every narrow read. */
function wholeLog(storage: DurableObjectStorage) {
  return RoomMessageRow.array()
    .parse(storage.sql.exec("SELECT * FROM messages ORDER BY id").toArray())
    .map(toRoomMessage)
}

function talk(count: number, botId: number | null): Line[] {
  return Array.from({ length: count }, () => ({ botId }))
}

/** A ref with a fresh id, as an upload would store it. */
const ref = (name: string) => ({ id: crypto.randomUUID(), name, mime: "text/plain", size: 3 })

/** The whole-log answer the RoomAgent gave before the narrow read. */
const wholeLogIds = (storage: DurableObjectStorage) =>
  wholeLog(storage).flatMap((message) => message.attachments.map((file) => file.id))

/** A room of `lines` user messages whose `attachments` cells are set by message id. */
function withFiles(lines: number, files: Record<number, string | null>) {
  const { storage, reads } = room(talk(lines, null))

  for (const [id, cell] of Object.entries(files)) {
    storage.sql.exec("UPDATE messages SET attachments = ? WHERE id = ?", cell, Number(id))
  }

  reads.rows = 0

  return { storage, reads }
}

describe("latestRoomMessages", () => {
  test("returns the newest messages oldest first, reading only those rows", () => {
    const { storage, reads } = room(talk(50, null))
    const latest = latestRoomMessages(storage, 3)

    expect(reads.rows).toBe(3)
    expect(latest).toHaveLength(3)
    expect(latest).toEqual(wholeLog(storage).slice(-3))
  })

  test("returns the whole log when it is shorter than the limit", () => {
    const { storage } = room(talk(2, null))

    expect(latestRoomMessages(storage, 20)).toEqual(wholeLog(storage))
  })
})

describe("memberContext", () => {
  const logs: Record<string, Line[]> = {
    empty: [],
    "never answered, short room": [...talk(3, null), { botId: BEA }],
    "never answered, long room": [...talk(30, null), { botId: BEA }, ...talk(5, null)],
    "never answered, failures in the window": [
      ...talk(30, null),
      { botId: ADA, failed: true },
      { botId: BEA, failed: true },
      ...talk(3, null),
    ],
    "answered long ago": [...talk(10, null), { botId: ADA }, ...talk(60, null)],
    "answered, then failed": [
      ...talk(40, null),
      { botId: ADA },
      { botId: null },
      { botId: ADA, failed: true },
      { botId: BEA },
    ],
    "answered last": [...talk(40, null), { botId: ADA }],
  }

  for (const [name, lines] of Object.entries(logs)) {
    test(`matches the whole-log answer: ${name}`, () => {
      const { storage } = room(lines)
      const full = wholeLog(storage)

      expect(memberContext(storage, ADA)).toEqual({
        unseen: unseenBy(full, ADA),
        lastId: full.at(-1)?.id ?? 0,
      })
    })
  }

  test("reads from the member's last answer instead of the whole log", () => {
    const { storage, reads } = room([...talk(500, null), { botId: ADA }, ...talk(4, null)])

    memberContext(storage, ADA)

    expect(reads.rows).toBe(5)
  })

  test("reads only the first-turn window for a member that never answered", () => {
    const { storage, reads } = room(talk(500, null))

    memberContext(storage, ADA)

    expect(reads.rows).toBe(FIRST_CONTEXT)
  })
})

describe("roomAttachmentIds", () => {
  test("an empty room and a room with no files have none", () => {
    expect(roomAttachmentIds(room([]).storage)).toEqual([])
    expect(roomAttachmentIds(room(talk(12, null)).storage)).toEqual([])
  })

  test("matches the whole-log answer, in log order, over empty, unreadable and legacy cells", () => {
    const { storage } = withFiles(30, {
      2: JSON.stringify([ref("a.txt"), ref("b.txt")]),
      7: JSON.stringify([]),
      9: "",
      14: JSON.stringify([{ id: "not-a-uuid", name: "x", mime: "x", size: 1 }]),
      21: JSON.stringify([ref("c.txt")]),
      29: JSON.stringify(Array.from({ length: 40 }, (_, index) => ref(`${index}.txt`))),
    })

    expect(roomAttachmentIds(storage)).toEqual(wholeLogIds(storage))
    expect(roomAttachmentIds(storage)).toHaveLength(3)
  })

  test("reads only the rows that carry files, through their index", () => {
    const { storage, reads } = withFiles(500, {
      40: JSON.stringify([ref("a.txt")]),
      400: JSON.stringify([ref("b.txt")]),
    })

    expect(roomAttachmentIds(storage)).toHaveLength(2)
    expect(reads.rows).toBe(2)

    const plan = storage.sql
      .exec<{ detail: string }>(
        "EXPLAIN QUERY PLAN SELECT attachments FROM messages WHERE attachments IS NOT NULL ORDER BY id",
      )
      .toArray()
      .map((row) => row.detail)
      .join("\n")

    expect(plan).toContain("messages_with_attachments")
  })
})
