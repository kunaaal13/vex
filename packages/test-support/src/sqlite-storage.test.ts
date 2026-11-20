import { afterEach, describe, expect, test } from "bun:test"

import { sqliteStorage } from "./sqlite-storage"

/**
 * The fake cursor's contract, as the workerd runtime's `SqlStorageCursor` behaves (checked against
 * Miniflare 5 / workerd 2026-11): a cursor is single-use, and every read consumes the rows it returns.
 */

const cleanup: (() => void)[] = []

/** Storage with a table holding 1, 2 and 3. */
function setup() {
  const { storage, close } = sqliteStorage()

  cleanup.push(close)
  storage.sql.exec("CREATE TABLE t (n INTEGER)")
  storage.sql.exec("INSERT INTO t VALUES (1), (2), (3)")

  return storage.sql
}

afterEach(() => {
  for (const close of cleanup.splice(0)) close()
})

describe("sqliteStorage cursor", () => {
  test("toArray returns the rows not yet read, once", () => {
    const sql = setup()
    const cursor = sql.exec("SELECT n FROM t ORDER BY n")

    expect(cursor.next()).toEqual({ done: false, value: { n: 1 } })
    expect(cursor.toArray()).toEqual([{ n: 2 }, { n: 3 }])
    expect(cursor.toArray()).toEqual([])
    expect(cursor.next()).toEqual({ done: true, value: undefined })
  })

  test("iterating consumes: a second pass sees nothing", () => {
    const sql = setup()
    const cursor = sql.exec("SELECT n FROM t ORDER BY n")

    expect([...cursor]).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }])
    expect([...cursor]).toEqual([])
  })

  test("each iterator is a new object over the same rows", () => {
    const sql = setup()
    const cursor = sql.exec("SELECT n FROM t ORDER BY n")
    const iterator = cursor[Symbol.iterator]()

    expect(iterator).not.toBe(cursor)
    expect(iterator.next()).toEqual({ done: false, value: { n: 1 } })
    expect(cursor.toArray()).toEqual([{ n: 2 }, { n: 3 }])
  })

  test("one reads exactly one row and consumes it", () => {
    const sql = setup()
    const cursor = sql.exec("SELECT n FROM t WHERE n = 2")

    expect(cursor.one()).toEqual({ n: 2 })
    expect(cursor.toArray()).toEqual([])
  })

  test("one throws on no rows, including after the rows were read", () => {
    const sql = setup()
    const read = sql.exec("SELECT n FROM t WHERE n = 2")

    read.toArray()

    const none = "Expected exactly one result from SQL query, but got no results."

    expect(() => sql.exec("SELECT n FROM t WHERE n > 9").one()).toThrow(none)
    expect(() => read.one()).toThrow(none)
  })

  test("one throws on several rows and leaves nothing to read", () => {
    const sql = setup()
    const cursor = sql.exec("SELECT n FROM t ORDER BY n")

    expect(() => cursor.one()).toThrow(
      "Expected exactly one result from SQL query, but got multiple results.",
    )
    expect(cursor.toArray()).toEqual([])
  })

  test("rowsWritten counts the rows a statement changed; columnNames names the result", () => {
    const sql = setup()

    expect(sql.exec("INSERT INTO t VALUES (4), (5)").rowsWritten).toBe(2)
    expect(sql.exec("UPDATE t SET n = n WHERE n >= 4").rowsWritten).toBe(2)
    expect(sql.exec("SELECT n AS x FROM t").columnNames).toEqual(["x"])
  })

  test("blobs bind and read back as ArrayBuffer", () => {
    const sql = setup()

    sql.exec("CREATE TABLE b (data BLOB)")
    sql.exec("INSERT INTO b VALUES (?)", new Uint8Array([1, 2, 3]).buffer)

    const { data } = sql.exec("SELECT data FROM b").one()

    expect(data).toBeInstanceOf(ArrayBuffer)
    expect(data).toEqual(new Uint8Array([1, 2, 3]).buffer)
  })
})
