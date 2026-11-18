# @vex/test-support

Fakes for `bun test`. A dev dependency only: nothing in the Worker, the browser or the runner imports it.

| Import                             | Contents                                                                                                                                                                                                                       | Kind      |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- |
| `@vex/test-support/sqlite-storage` | `sqliteStorage()` → `SqliteTestStorage` (`{ storage, close }`): a `DurableObjectStorage` over in-memory `bun:sqlite`. `sql.exec` (with `toArray`, `one`, iteration, `rowsWritten`) and `transactionSync` work; the rest throws | effectful |
| `@vex/test-support/git`            | `gitSandbox()` → `{ root, exec, directory, repository, close }`: a temp root that a real `git` binary cannot commit outside of; `GIT_TEST_TIMEOUT_MS`, the per-test budget its commands need                                   | effectful |
| `@vex/test-support/permissions`    | `pendingConsent()`, `standingRule()`, `proposedConsent()`: the consent, rule and store-input literals the gate tests need, every field set and overridable                                                                     | plain     |

- The permission builders exist because the gate's tests were retyping the same consent and rule
  objects in four files, and a field added to either type cost an edit in each of them. Pass only
  what the test is about.
- Domain stores take the real `DurableObjectStorage` type, so tests run them unchanged against real SQLite.
- Foreign keys are on, as in a Durable Object.
- This tests SQL stores, not the Workers runtime: alarms, RPC across restarts, socket delivery, D1 and R2 still need checks against the actual runtime.

## Running git in a test

Every test that runs a real `git` binary goes through `gitSandbox()`, and every command it runs
goes through `sandbox.exec`. Call `sandbox.close()` from `afterAll`. Every test that drives it
declares `GIT_TEST_TIMEOUT_MS` as its budget: bun's default of five seconds expires on a machine
running other work, because each git write costs an extra process.

- **The repository is the sandbox's own.** `GIT_CEILING_DIRECTORIES` stops git's upward search at
  the sandbox root, every directory an argument names is resolved and refused when it lands outside,
  and before each write `rev-parse` must report a git dir inside the root and a `--show-toplevel`
  equal to the directory the test named. That last pair is what closes the `.git` file: a linked
  worktree or a submodule looks sandboxed from its work tree while its objects and refs live in the
  repository it was cut from.
- **The user's git does not reach it.** `GIT_DIR`, `GIT_WORK_TREE` and the rest of git's pointers are
  removed, including `GIT_CONFIG_COUNT`, `GIT_CONFIG_PARAMETERS` (what `git -c` passes down) and
  the `GIT_AUTHOR_*` and `GIT_COMMITTER_*` identity, all of which beat the config file. `HOME`, `GIT_CONFIG_GLOBAL` and `GIT_CONFIG_NOSYSTEM` give
  the sandbox its own identity (`Vex Test <test@vex.invalid>`), so no test needs `-c user.name`.
- **`sandbox.repository(prefix)`** makes a repository with one commit of `a.txt`;
  **`sandbox.directory(prefix)`** makes an empty directory for a test that initializes its own.
- The checks cost one extra `rev-parse` per write and nothing per read. A write to a directory with
  no repository of its own is refused rather than passed to git.
