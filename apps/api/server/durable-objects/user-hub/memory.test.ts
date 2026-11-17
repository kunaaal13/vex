import { afterEach, describe, expect, test } from "bun:test"

import { USER_HUB_MIGRATIONS } from "@vex/server/database/user-hub"
import { applyMigrations } from "@vex/server/lib/sqlite/migrations"

import { sqliteStorage } from "../../../../../packages/test-support/src/sqlite-storage"
import { UserHubMemory, type UserHubMemoryDependencies } from "./memory"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  applyMigrations(storage, USER_HUB_MIGRATIONS)

  const sql: UserHubMemoryDependencies["sql"] = <T>(
    strings: TemplateStringsArray,
    ...values: (string | number | boolean | null)[]
  ): T[] => {
    const bindings = values.map((value) => {
      if (value === true) return 1

      if (value === false) return 0

      return value
    })

    return storage.sql
      .exec<T & Record<string, SqlStorageValue>>(strings.join("?"), ...bindings)
      .toArray()
  }

  const memory = new UserHubMemory({ storage, sql, getBot: () => null })

  return { memory, storage }
}

describe("UserHubMemory", () => {
  test("compare-and-set accepts the loaded version and returns the current copy on conflict", () => {
    const { memory } = setup()

    expect(memory.getUserMemory()).toEqual({ body: "", updatedAt: null })
    expect(memory.writeUserMemory({ body: "first", expectedUpdatedAt: null }).saved).toBe(true)

    const first = memory.getUserMemory()

    expect(first.body).toBe("first")
    expect(first.updatedAt).toBeNumber()
    expect(memory.writeUserMemory({ body: "stale", expectedUpdatedAt: null })).toEqual({
      saved: false,
      memory: first,
    })
    expect(memory.userMemoryHistory()).toHaveLength(1)

    const saved = memory.writeUserMemory({ body: "second", expectedUpdatedAt: first.updatedAt })

    expect(saved).toEqual({ saved: true, memory: memory.getUserMemory() })
    expect(saved.memory.body).toBe("second")
  })

  test("records user writes newest first with revision and author identity", () => {
    const { memory } = setup()

    memory.setUserMemory({ body: "first" })
    memory.setUserMemory({ body: "second" })

    expect(
      memory.userMemoryHistory().map(({ revision, body, actor, source, restoredFrom }) => ({
        revision,
        body,
        actor,
        source,
        restoredFrom,
      })),
    ).toEqual([
      { revision: 2, body: "second", actor: "user", source: null, restoredFrom: null },
      { revision: 1, body: "first", actor: "user", source: null, restoredFrom: null },
    ])
  })

  test("restores a historical body as a new attributed revision", () => {
    const { memory } = setup()

    memory.setUserMemory({ body: "first" })
    memory.setUserMemory({ body: "second" })

    const [latest, first] = memory.userMemoryHistory()

    if (!latest || !first) throw new Error("Expected two memory revisions")

    memory.restoreUserMemory({ id: first.id, expectedRevision: latest.revision })

    expect(memory.getUserMemory().body).toBe("first")
    expect(memory.userMemoryHistory()).toHaveLength(3)
    expect(memory.userMemoryHistory()[0]).toMatchObject({
      revision: 3,
      body: "first",
      actor: "user",
      source: null,
      restoredFrom: first.id,
    })
  })

  test("rejects a stale restore without changing the current body or history", () => {
    const { memory } = setup()

    memory.setUserMemory({ body: "first" })

    const [first] = memory.userMemoryHistory()

    if (!first) throw new Error("Expected a memory revision")

    memory.setUserMemory({ body: "second" })

    const before = memory.getUserMemory()
    const history = memory.userMemoryHistory()

    expect(() =>
      memory.restoreUserMemory({ id: first.id, expectedRevision: first.revision }),
    ).toThrow("changed since")
    expect(memory.getUserMemory()).toEqual(before)
    expect(memory.userMemoryHistory()).toEqual(history)
  })

  test("rejects a write from a missing bot before storing a body or history", () => {
    const { memory } = setup()

    expect(() =>
      memory.botWriteUserMemory({
        body: "deleted bot",
        botId: 1,
        threadId: 2,
        turnId: 3,
      }),
    ).toThrow("This bot no longer exists.")
    expect(memory.getUserMemory()).toEqual({ body: "", updatedAt: null })
    expect(memory.userMemoryHistory()).toEqual([])
  })

  test("rolls back the history revision when the body write fails", () => {
    const { memory, storage } = setup()

    memory.setUserMemory({ body: "before" })

    const before = memory.getUserMemory()
    const history = memory.userMemoryHistory()

    storage.sql.exec(`CREATE TRIGGER fail_user_memory BEFORE UPDATE ON user_memory
      BEGIN SELECT RAISE(ABORT, 'write blocked'); END`)

    expect(() => memory.setUserMemory({ body: "must roll back" })).toThrow("write blocked")
    expect(memory.getUserMemory()).toEqual(before)
    expect(memory.userMemoryHistory()).toEqual(history)
  })
})
