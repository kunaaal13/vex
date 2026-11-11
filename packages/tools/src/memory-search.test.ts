import { afterEach, describe, expect, test } from "bun:test"

import { BOT_AGENT_MIGRATIONS } from "@kriyabot/database/bot-agent"
import { applyMigrations } from "@kriyabot/database/durable-migrations"
import { sqliteStorage } from "@kriyabot/test-support/sqlite-storage"

import { runBuiltin } from "./builtin-tools"
import { ftsQuery, searchMemory } from "./memory-search"
import { deleteMemory, writeMemory } from "./memory-store"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

const user = { actor: "user", source: null, restoredFrom: null }

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, BOT_AGENT_MIGRATIONS)

  return storage
}

describe("memory search", () => {
  test("queries are plain words: operators and quotes in them stay text", () => {
    expect(ftsQuery('tea OR "coffee" NEAR(x)')).toBe('"tea" "or" "coffee" "near"')
    expect(ftsQuery("tea coffee", true)).toBe('"tea" OR "coffee"')
    expect(ftsQuery("a ?")).toBe("")
  })

  test("finds files by their words; the index follows writes and deletes", async () => {
    const storage = setup()

    writeMemory(storage, "people.md", "Asha prefers morning calls on Tuesdays", 1, user)
    writeMemory(
      storage,
      "archive.md",
      "- 2026-01-02: The invoice portal moved to billing.example",
      1,
      user,
    )

    expect(searchMemory(storage, "invoice portal")[0]?.path).toBe("archive.md")
    expect(searchMemory(storage, "Asha calls")[0]?.snippet).toContain("[Asha]")

    writeMemory(storage, "people.md", "Ravi prefers email", 2, user)
    expect(searchMemory(storage, "Asha")).toEqual([])

    deleteMemory(storage, "people.md", 3, user)
    expect(searchMemory(storage, "Ravi")).toEqual([])

    const tool = await runBuiltin(storage, "memory_search", { query: "billing portal" }, 4, user)

    expect(tool.output).toContain("archive.md:")
  })

  test("with no file holding every word, files with any of them come back", () => {
    const storage = setup()

    writeMemory(storage, "a.md", "garden roses", 1, user)

    expect(searchMemory(storage, "roses spaceship").map((hit) => hit.path)).toEqual(["a.md"])
  })
})
