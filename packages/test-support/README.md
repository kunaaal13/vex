# @vex/test-support

Fakes for `bun test`. A dev dependency only: nothing in the Worker, the browser or the runner imports it.

| Import                             | Contents                                                                                                                                                                                                                       | Kind      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `@vex/test-support/sqlite-storage` | `sqliteStorage()` → `SqliteTestStorage` (`{ storage, close }`): a `DurableObjectStorage` over in-memory `bun:sqlite`. `sql.exec` (with `toArray`, `one`, iteration, `rowsWritten`) and `transactionSync` work; the rest throws | effectful |

- Domain stores take the real `DurableObjectStorage` type, so tests run them unchanged against real SQLite.
- Foreign keys are on, as in a Durable Object.
- This tests SQL stores, not the Workers runtime: alarms, RPC across restarts, socket delivery, D1 and R2 still need checks against the actual runtime.
