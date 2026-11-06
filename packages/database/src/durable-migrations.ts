/**
 * Versioned schema for a Durable Object's SQLite. A migration is its position in the list, so
 * entries are append-only: change the schema by adding a new entry, never by editing an old one.
 */
export type Migrations = readonly string[]

const LEDGER = `CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at INTEGER NOT NULL
)`

/** Applies every migration newer than the ledger, all in one transaction. Call from `onStart`. */
export function applyMigrations(storage: DurableObjectStorage, migrations: Migrations): void {
  storage.transactionSync(() => {
    storage.sql.exec(LEDGER)

    const row = storage.sql
      .exec<{ version: number | null }>("SELECT MAX(version) AS version FROM schema_migrations")
      .one()

    const current = row.version ?? 0

    for (const [index, ddl] of migrations.entries()) {
      const version = index + 1

      if (version <= current) continue

      storage.sql.exec(ddl)
      storage.sql.exec(
        "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
        version,
        Date.now(),
      )
    }
  })
}
