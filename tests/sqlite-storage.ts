import { Database } from "bun:sqlite"

import type { DurableObjectStorage } from "@cloudflare/workers-types"

/** Real SQLite with the small synchronous DO storage surface used by domain stores. */
export function sqliteStorage(): { storage: DurableObjectStorage; close: () => void } {
  const db = new Database(":memory:")

  db.exec("PRAGMA foreign_keys = ON")

  const storage = {
    sql: {
      exec(query: string, ...bindings: (string | number | null)[]) {
        const rows = db.prepare(query).all(...bindings)

        return {
          toArray: () => rows,
          one: () => {
            if (rows.length !== 1) throw new Error(`Expected one row, received ${rows.length}`)

            return rows[0]
          },
        }
      },
    },
    transactionSync<T>(callback: () => T): T {
      return db.transaction(callback)()
    },
  } as unknown as DurableObjectStorage

  return { storage, close: () => db.close() }
}
