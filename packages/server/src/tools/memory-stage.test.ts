import { afterEach, describe, expect, test } from "bun:test"

import { BOT_AGENT_MIGRATIONS } from "@vex/server/database/bot-agent"
import { applyMigrations } from "@vex/server/database/durable-migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

import { runBuiltin } from "./builtin-tools"
import { commitStagedMemory } from "./memory-commit"
import { botAuthor } from "./memory-history"
import { discardStaged } from "./memory-stage"
import { readMemory, writeMemory } from "./memory-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const bot = botAuthor({ botId: 1, threadId: 1, turnId: 7 })
const user = { actor: "user", source: null, restoredFrom: null }

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  return storage
}

describe("staged memory writes", () => {
  test("a turn reads its own writes; they land only when it finishes", async () => {
    const storage = setup()

    await runBuiltin(storage, "memory_write", { path: "notes.md", content: "A" }, 1, bot, 7)
    await runBuiltin(storage, "memory_note", { text: "Likes tea" }, 2, bot, 7)

    expect(readMemory(storage, "notes.md")).toBeNull()
    expect((await runBuiltin(storage, "memory_read", { path: "notes.md" }, 3, bot, 7)).output).toBe(
      "A",
    )
    expect((await runBuiltin(storage, "memory_read", {}, 3, bot, 7)).output).toContain("MEMORY.md")

    expect(commitStagedMemory(storage, 7, 4, bot)).toEqual({
      saved: ["notes.md", "MEMORY.md"],
      skipped: [],
    })
    expect(readMemory(storage, "notes.md")?.body).toBe("A")
    expect(readMemory(storage, "MEMORY.md")?.body).toContain("Likes tea")
  })

  test("a dropped turn writes nothing", async () => {
    const storage = setup()

    await runBuiltin(storage, "memory_write", { path: "notes.md", content: "A" }, 1, bot, 7)
    discardStaged(storage, 7)

    expect(commitStagedMemory(storage, 7, 2, bot)).toEqual({ saved: [], skipped: [] })
    expect(readMemory(storage, "notes.md")).toBeNull()
  })

  test("a file the user changed meanwhile keeps the user's version", async () => {
    const storage = setup()

    writeMemory(storage, "notes.md", "Original", 0, user)
    await runBuiltin(storage, "memory_write", { path: "notes.md", content: "Bot" }, 1, bot, 7)
    writeMemory(storage, "notes.md", "User edit", 2, user)

    expect(commitStagedMemory(storage, 7, 3, bot).skipped).toEqual(["notes.md"])
    expect(readMemory(storage, "notes.md")?.body).toBe("User edit")
  })
})
