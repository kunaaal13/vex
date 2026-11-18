# @vex/test-support

Fakes for `bun test`. A dev dependency only: nothing in the Worker, the browser or the runner imports it.

| Import                             | Contents                                                                                                                                                                                                                       | Kind      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `@vex/test-support/sqlite-storage` | `sqliteStorage()` → `SqliteTestStorage` (`{ storage, close }`): a `DurableObjectStorage` over in-memory `bun:sqlite`. `sql.exec` (with `toArray`, `one`, iteration, `rowsWritten`) and `transactionSync` work; the rest throws | effectful |
| `@vex/test-support/git`            | `gitSandbox()` → `{ root, exec, directory, repository, close }`: a temp root that a real `git` binary cannot commit outside of                                                                                                 | effectful |

- Domain stores take the real `DurableObjectStorage` type, so tests run them unchanged against real SQLite.
- Foreign keys are on, as in a Durable Object.
- This tests SQL stores, not the Workers runtime: alarms, RPC across restarts, socket delivery, D1 and R2 still need checks against the actual runtime.

## Running git in a test

Every test that runs a real `git` binary goes through `gitSandbox()`, and every command it runs
goes through `sandbox.exec`. Call `sandbox.close()` from `afterAll`.

- **The repository is the sandbox's own.** `GIT_CEILING_DIRECTORIES` stops git's upward search at
  the sandbox root, every path an argument names is resolved and refused when it lands outside, and
  each command's `rev-parse --show-toplevel` must equal the directory the test named. A test that
  points git at a real repository fails loudly instead of committing into it.
- **The user's git does not reach it.** `GIT_DIR`, `GIT_WORK_TREE` and the rest of git's exported
  pointers are removed, since a git hook exports `GIT_DIR` and a test run from one would commit into
  the repository the hook belongs to. `HOME`, `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM` give the
  sandbox its own identity (`Vex Test <test@vex.invalid>`), so no test needs `-c user.name`.
- **`sandbox.repository(prefix)`** makes a repository with one commit of `a.txt`;
  **`sandbox.directory(prefix)`** makes an empty directory for a test that initializes its own.
