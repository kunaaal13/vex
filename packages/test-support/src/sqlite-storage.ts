import { Database, type SQLQueryBindings } from "bun:sqlite"

import { isArrayBuffer, isUint8Array } from "@vex/core/shared/guards"

type Row = Record<string, SqlStorageValue>

/** Throws for a storage member the domain stores never call. */
function unsupported(member: string): never {
  throw new Error(`sqliteStorage does not support ${member}`)
}

/**
 * A finished query's rows, read the way a Durable Object cursor reads them: single use, so
 * `next`, `toArray`, `one` and iteration all consume what they return. `rowsRead` counts rows
 * returned; the runtime counts rows scanned, so tests should not assert on it.
 */
class RowCursor<T extends Row> implements SqlStorageCursor<T> {
  columnNames: string[]
  private index = 0
  private readonly rows: T[]
  private readonly written: number

  constructor(rows: T[] = [], columnNames: string[] = [], written = 0) {
    this.rows = rows
    this.columnNames = columnNames
    this.written = written
  }

  get rowsRead() {
    return this.rows.length
  }

  get rowsWritten() {
    return this.written
  }

  next(): IteratorResult<T, undefined> {
    const row = this.rows[this.index]

    if (!row) return { done: true, value: undefined }

    this.index++

    return { done: false, value: row }
  }

  toArray() {
    const rest = this.rows.slice(this.index)

    this.index = this.rows.length

    return rest
  }

  /** The runtime's messages, so a test can match what production would throw. */
  one() {
    const first = this.next()

    if (first.done) {
      throw new Error("Expected exactly one result from SQL query, but got no results.")
    }

    if (this.toArray().length > 0) {
      throw new Error("Expected exactly one result from SQL query, but got multiple results.")
    }

    return first.value
  }

  raw<U extends SqlStorageValue[]>(): IterableIterator<U> {
    return unsupported("cursor.raw")
  }

  // A fresh iterator each call, sharing this cursor's position, as the runtime's does.
  *[Symbol.iterator](): IterableIterator<T> {
    for (let row = this.next(); !row.done; row = this.next()) yield row.value
  }
}

/** Prepared statements are not supported; present only to satisfy `SqlStorage`. */
class Statement {
  readonly supported = false
}

/** `ctx.storage.sql` over one bun:sqlite database. */
class Sql implements SqlStorage {
  Cursor = RowCursor
  Statement = Statement
  private readonly db: Database

  constructor(db: Database) {
    this.db = db
  }

  get databaseSize() {
    return 0
  }

  exec<T extends Row>(
    query: string,
    ...bindings: (SQLQueryBindings | ArrayBuffer)[]
  ): SqlStorageCursor<T> {
    const before = this.totalChanges()
    const statement = this.db.prepare<T, SQLQueryBindings[]>(query)
    // Cloudflare binds and returns blobs as ArrayBuffer; bun:sqlite uses Uint8Array both ways.
    const rows = statement.all(
      ...bindings.map((value) => (isArrayBuffer(value) ? new Uint8Array(value) : value)),
    )

    for (const row of rows) {
      for (const [key, value] of Object.entries(row)) {
        if (isUint8Array(value)) Object.assign(row, { [key]: new Uint8Array(value).buffer })
      }
    }

    return new RowCursor(rows, statement.columnNames, this.totalChanges() - before)
  }

  private totalChanges() {
    return this.db.prepare<{ n: number }, []>("SELECT total_changes() AS n").get()?.n ?? 0
  }
}

/** The synchronous slice of `DurableObjectStorage` that domain stores use; async members throw. */
class SqliteStorage implements DurableObjectStorage {
  sql: Sql
  kv: SyncKvStorage = {
    get: () => unsupported("kv.get"),
    list: () => unsupported("kv.list"),
    put: () => unsupported("kv.put"),
    delete: () => unsupported("kv.delete"),
  }
  private readonly db: Database

  constructor(db: Database) {
    this.db = db
    this.sql = new Sql(db)
  }

  transactionSync<T>(closure: () => T): T {
    return this.db.transaction(closure)()
  }

  get(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support get"))
  }

  list(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support list"))
  }

  put(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support put"))
  }

  delete(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support delete"))
  }

  deleteAll(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support deleteAll"))
  }

  transaction(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support transaction"))
  }

  getAlarm(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support getAlarm"))
  }

  setAlarm(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support setAlarm"))
  }

  deleteAlarm(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support deleteAlarm"))
  }

  sync(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support sync"))
  }

  getCurrentBookmark(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support getCurrentBookmark"))
  }

  getBookmarkForTime(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support getBookmarkForTime"))
  }

  onNextSessionRestoreBookmark(): Promise<never> {
    return Promise.reject(new Error("sqliteStorage does not support onNextSessionRestoreBookmark"))
  }
}

/** A test's storage, and how to close the database behind it. */
export interface SqliteTestStorage {
  storage: DurableObjectStorage
  close: () => void
}

/** Real in-memory SQLite behind the Durable Object storage type, for store tests. */
export function sqliteStorage(): SqliteTestStorage {
  const db = new Database(":memory:")

  db.exec("PRAGMA foreign_keys = ON")

  return { storage: new SqliteStorage(db), close: () => db.close() }
}
