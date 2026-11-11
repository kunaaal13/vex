import { afterEach, describe, expect, test } from "bun:test"

import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { sqliteStorage } from "@kriyabot/test-support/sqlite-storage"

import {
  botAuthor,
  memoryHead,
  memoryRevisions,
  restoreTarget,
  USER_AUTHOR,
} from "./memory-history"
import { deleteMemory, readMemory, writeMemory } from "./memory-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  return storage
}

describe("memory history", () => {
  test("every write and delete becomes a version, with who made it", () => {
    const storage = setup()
    const bot = botAuthor({ botId: 2, threadId: 3, turnId: 4 })

    writeMemory(storage, "MEMORY.md", "first", 10, bot)
    writeMemory(storage, "MEMORY.md", "second", 20, USER_AUTHOR)
    deleteMemory(storage, "MEMORY.md", 30, USER_AUTHOR)

    const history = memoryRevisions(storage, "MEMORY.md")

    expect(history.map((row) => [row.revision, row.body, row.actor])).toEqual([
      [3, null, "user"],
      [2, "second", "user"],
      [1, "first", "bot:2"],
    ])
    expect(history.at(-1)?.source).toEqual({ botId: 2, threadId: 3, turnId: 4 })
    expect(readMemory(storage, "MEMORY.md")).toBeNull()
  })

  test("a file written before history existed is kept as its first version", () => {
    const storage = setup()

    storage.sql.exec(
      "INSERT INTO memory (path, body, rev, updated_at) VALUES ('notes.md', 'old', 1, 1)",
    )
    writeMemory(storage, "notes.md", "new", 5, USER_AUTHOR)

    expect(memoryRevisions(storage, "notes.md").map((row) => [row.body, row.actor])).toEqual([
      ["new", "user"],
      ["old", "earlier"],
    ])
  })

  test("secrets are redacted in the history", () => {
    const storage = setup()

    writeMemory(storage, "keys.md", "token sk-abcdefghijklmnopqrstuvwxyz123456", 1, USER_AUTHOR)

    expect(memoryRevisions(storage, "keys.md")[0]?.body).not.toContain("sk-abcdefghijklmnop")
  })

  test("a restore runs only while the file is still at the version the user saw", () => {
    const storage = setup()

    writeMemory(storage, "MEMORY.md", "a", 1, USER_AUTHOR)
    writeMemory(storage, "MEMORY.md", "b", 2, USER_AUTHOR)

    const [, first] = memoryRevisions(storage, "MEMORY.md")

    if (!first) throw new Error("no history")

    expect(restoreTarget(storage, first.id, memoryHead(storage, "MEMORY.md")).body).toBe("a")
    expect(() => restoreTarget(storage, first.id, 1)).toThrow("changed since")
  })
})
