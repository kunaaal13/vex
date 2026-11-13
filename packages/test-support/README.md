# @kriyabot/test-support

Fakes for `bun test`. A dev dependency only: nothing in the Worker, the browser or the runner imports it.

| Import                                  | Contents                                                                                                                                                                                                                       | Kind      |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `@kriyabot/test-support/sqlite-storage` | `sqliteStorage()` → `SqliteTestStorage` (`{ storage, close }`): a `DurableObjectStorage` over in-memory `bun:sqlite`. `sql.exec` (with `toArray`, `one`, iteration, `rowsWritten`) and `transactionSync` work; the rest throws | effectful |

- Domain stores take the real `DurableObjectStorage` type, so tests run them unchanged against real SQLite.
- Foreign keys are on, as in a Durable Object.
