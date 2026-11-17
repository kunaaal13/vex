import { afterEach, expect, test } from "bun:test"

import { applyMigrations } from "@vex/server/lib/sqlite/migrations"
import { sqliteStorage } from "@vex/test-support/sqlite-storage"

const cleanup: (() => void)[] = []

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

function freshStorage() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)

  return storage
}

test("an empty database applies migrations in order and records each version", () => {
  const storage = freshStorage()
  const before = Date.now()

  applyMigrations(storage, [
    "CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT NOT NULL)",
    "INSERT INTO notes (id, body) VALUES (1, 'first')",
    "UPDATE notes SET body = body || ' then second' WHERE id = 1",
  ])

  expect(storage.sql.exec("SELECT body FROM notes").one()).toEqual({ body: "first then second" })

  const ledger = storage.sql
    .exec<{ version: number; applied_at: number }>(
      "SELECT version, applied_at FROM schema_migrations ORDER BY version",
    )
    .toArray()

  expect(ledger.map((entry) => entry.version)).toEqual([1, 2, 3])

  for (const entry of ledger) {
    expect(entry.applied_at).toBeGreaterThanOrEqual(before)
    expect(entry.applied_at).toBeLessThanOrEqual(Date.now())
  }
})

test("reapplying a history is a no-op for data and the ledger", () => {
  const storage = freshStorage()
  const history = [
    "CREATE TABLE notes (body TEXT NOT NULL)",
    "INSERT INTO notes (body) VALUES ('once')",
  ]

  applyMigrations(storage, history)

  const ledger = storage.sql.exec("SELECT * FROM schema_migrations ORDER BY version").toArray()

  applyMigrations(storage, history)

  expect(storage.sql.exec("SELECT body FROM notes").toArray()).toEqual([{ body: "once" }])
  expect(storage.sql.exec("SELECT * FROM schema_migrations ORDER BY version").toArray()).toEqual(
    ledger,
  )
})

test("appending migrations applies only the new versions", () => {
  const storage = freshStorage()
  const history = [
    "CREATE TABLE notes (body TEXT NOT NULL)",
    "INSERT INTO notes (body) VALUES ('first')",
  ]

  applyMigrations(storage, history)
  applyMigrations(storage, [...history, "INSERT INTO notes (body) VALUES ('second')"])

  expect(storage.sql.exec("SELECT body FROM notes ORDER BY rowid").toArray()).toEqual([
    { body: "first" },
    { body: "second" },
  ])
  expect(
    storage.sql.exec("SELECT version FROM schema_migrations ORDER BY version").toArray(),
  ).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }])
})

test("a failed initial migration rolls back tables and the ledger", () => {
  const storage = freshStorage()

  expect(() =>
    applyMigrations(storage, [
      "CREATE TABLE notes (body TEXT NOT NULL)",
      "INSERT INTO missing_table (body) VALUES ('fails')",
    ]),
  ).toThrow()

  expect(
    storage.sql
      .exec("SELECT name FROM sqlite_master WHERE name IN ('notes', 'schema_migrations')")
      .toArray(),
  ).toEqual([])

  applyMigrations(storage, ["CREATE TABLE notes (body TEXT NOT NULL)"])

  expect(storage.sql.exec("SELECT version FROM schema_migrations").toArray()).toEqual([
    { version: 1 },
  ])
})

test("a failed append preserves prior versions and rolls back every pending change", () => {
  const storage = freshStorage()
  const history = [
    "CREATE TABLE notes (body TEXT NOT NULL)",
    "INSERT INTO notes (body) VALUES ('kept')",
  ]

  applyMigrations(storage, history)

  const ledger = storage.sql.exec("SELECT * FROM schema_migrations ORDER BY version").toArray()

  expect(() =>
    applyMigrations(storage, [
      ...history,
      "UPDATE notes SET body = 'rolled back'",
      "ALTER TABLE notes ADD COLUMN draft TEXT",
      "INSERT INTO missing_table (body) VALUES ('fails')",
    ]),
  ).toThrow()

  expect(storage.sql.exec("SELECT * FROM notes").toArray()).toEqual([{ body: "kept" }])
  expect(storage.sql.exec("SELECT * FROM schema_migrations ORDER BY version").toArray()).toEqual(
    ledger,
  )

  applyMigrations(storage, [...history, "INSERT INTO notes (body) VALUES ('retried')"])

  expect(storage.sql.exec("SELECT body FROM notes ORDER BY rowid").toArray()).toEqual([
    { body: "kept" },
    { body: "retried" },
  ])
  expect(storage.sql.exec("SELECT MAX(version) AS version FROM schema_migrations").one()).toEqual({
    version: 3,
  })
})
