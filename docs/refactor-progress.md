# Package consolidation

Execution record for the approved refactor on `refactor/package-consolidation`. Current ownership is in [architecture](architecture.md); [constraints](constraints.md) remain binding.

## Baseline and decisions

Starting commit: `887827e` (2026-11-17). The worktree was clean. `bun run check`, `bun run build` and `git diff --check` exited 0. Existing lint warnings and desktop bundle-size warnings are not new failures.

- Keep four applications and five packages: `core`, `server`, `engines`, `runner`, `test-support`.
- Keep domain folders and explicit subpath exports; no root barrels or forwarding packages.
- Preserve D1/DO ownership, persisted identities, protocol compatibility and security semantics.
- Dependency review is manual by user decision. No dependency-cruiser or replacement analyzer.
- GitHub CI is excluded by user decision. Verification runs locally.
- Initial consolidation was committed as `3543823`; internal structure and backend utilities were committed as `9e260d6`. Nothing has been pushed or deployed, and storage migrations are unchanged.

## Phase results

| Phase                    | Implemented                                                                                                                                                                  | Verification boundary                                                                                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| 1. Baseline              | Source/dependency inventory; initial checks/builds                                                                                                                           | Recorded above                                                                                                   |
| 2. Guardrails            | Production-specific types, development/test configurations, desktop script test discovery, frozen standalone adapter dependencies                                            | Local typechecks and real isolated dependency installation; no automated architecture analyzer or CI             |
| 3. Characterization      | Turn/card/tool cleanup failures, approval precedence, failure classification, chat branching/revert, replay/visibility and room transport tests                              | Unit/hook tests plus local WebSocket and Node process tests; not deployed DO coverage                            |
| 4. Consolidation         | 23 packages reduced to five; pure contracts/policies separated from persistence/execution; consumers and documentation migrated; old packages removed                        | Explicit import/export and dependency inventory, typechecks and builds                                           |
| 5. Backend depth         | Memory commit module, resilient finalization, shared approval policy, tool outcome envelope, normalized attempt failures, Jev utility/budget workflows, redaction capability | Focused seams extracted; `BotHost` still exists for remaining orchestration rather than being replaced wholesale |
| 6. Frontend depth        | Draft/branch and revert workflows, pure replay transitions, independent outline readiness, visibility-aware receipts and typed room transport                                | Hook/workflow tests; no visual redesign or state-library replacement                                             |
| 7. Cleanup/runtime proof | Unused public subpaths made private, stale dependency/path references removed, standalone runtime lock, Node adapter smoke                                                   | Full Worker and packaged Electron runtime proof remains outstanding                                              |

## Package ownership

| Package        | Responsibility                                                                      |
| -------------- | ----------------------------------------------------------------------------------- |
| `core`         | Runtime-independent contracts, schemas, policies and projections, grouped by domain |
| `server`       | Persistence, authentication, credentials and server workflows                       |
| `engines`      | Provider and ACP execution with runtime-specific entry points                       |
| `runner`       | Local execution, processes, workspaces and delivery                                 |
| `test-support` | Shared test adapters and fixtures; never a production dependency                    |

Core imports no effectful implementations. Engines and runner do not import server. Runner may import engines. Packages do not import app implementations. Renderer imports must remain browser-safe transitively. Production typechecks run separately from Bun-enabled development/test configurations.

Migration mapping:

- `protocol`, `shared`, `rules`, `rooms` → core.
- `database`, `auth`, `vault` → server; consumer-facing contracts → core.
- `chat`, `projects`, `attachments` → core decisions/contracts and server effects.
- `routines`, `triggers`, `commitments`, `notify` → core/server automation domains.
- `tools`, `browser`, `mcp` → core definitions/policies and server integrations.
- `skills`, `templates`, `vector` → core contracts/decisions and server workflows.
- `engines` retains execution; shared pure metadata/contracts → core.
- `runner` and `test-support` retain their responsibilities.

## Review follow-up

Independent working-tree reviews found and resolved:

- Dynamic ACP dependencies omitted by the static import inventory: restored the original exact runner dependency pins.
- Failure classification placed in the Worker app: moved classifier/tests to `core/chat/attempt-failure`.
- Durable closure failures bypassing queue safety: pause the queue, propagate the failure, and always release runtime state. A regression test prevents success continuation.

Aggregate verification also exposed test-configuration discovery problems and a pre-existing global SDK mock interfering with the new room transport test. Fixes must pass the complete suite, not only focused tests.

## Verification

Final local verification (2026-11-17):

- `VEX_TEST_RUNTIME_INSTALL=1 bun run check` — exit 0; 1082 tests passed, including the real frozen runtime install. Existing lint warnings remain.
- `bun run build` — exit 0; desktop bundle-size warnings remain.
- `bun install --frozen-lockfile` — exit 0, no dependency changes.
- `git diff --check` — exit 0.
- Manual inventory: five packages, 224 explicit public subpaths, no unresolved workspace subpath imports/export targets, no declared production package cycles. All 348 migration-map destinations exist.
- Full desktop suite passes after replacing the global SDK mock with an injected connector.

Logs: `/tmp/vex-refactor-final-check.log` and `/tmp/vex-refactor-final-build.log`.

Known limits:

- Real Worker storage/auth/socket/restart flows have not been exercised against a running deployment.
- The Node adapter smoke uses a fixture child, not authenticated vendor ACP execution.
- Frozen adapter installation and renderer/main builds do not prove packaged Electron IPC, isolation, native addons or lifecycle behavior on each supported OS/CPU.
- If durable turn closure fails, the queue remains paused and the error propagates. Repair/restart reconciliation of the persisted open turn is not implemented by the new cleanup seam.

Do not treat this refactor as production-runtime sign-off until those integration checks are performed.

## Internal structure phase

Approved after `3543823`; implemented and verified, then committed with backend utilities as `9e260d6`.

- Move memory, Desk, Inbox, connectors, Jev, usage and domain schemas to their actual owners inside the existing packages.
- Split chat persistence by responsibility while preserving event/projection write atomicity and existing branch semantics.
- Extract UserHub workflows; group BotAgent modules; separate RunnerHub and Sandbox runtime responsibilities behind their existing RPC facades.
- Group Worker transport and HTTP routes without changing authentication, routing or protocol behavior.
- Organize engines, runner and Electron main by runtime responsibilities, keeping small CLI/preload/site areas shallow.
- Colocate single-page frontend code with its FSD page while retaining shared transport/cache infrastructure.
- Updated imports, explicit exports and source documentation. Removed transitional package aliases and schema/store forwarding exports after migrating consumers.

After this phase is complete, suggest the next pass, including reusable library and utility organization, and wait for user approval before implementing it. Audit actual shared helpers first; retain domain behavior with its owner rather than creating empty or catch-all folders.

### Structure verification (2026-11-17)

- `VEX_TEST_RUNTIME_INSTALL=1 bun run check` — exit 0; 1116 tests passed, including the isolated frozen runtime installation. Existing lint warnings remain.
- `bun run build` — exit 0; existing desktop chunk-size warnings remain.
- `bun install --frozen-lockfile` — exit 0; no dependency changes.
- `git diff --check` — exit 0.
- Manual inventory: five packages, 254 public subpaths; all explicit workspace imports, export targets and local documentation links resolve. No public method names were added or removed from UserHub, BotAgent, RunnerHub or Sandbox.
- Independent Standards and Spec reviews have no remaining actionable findings in the inspected changes. The Spec documentation finding was fixed and rechecked.

Logs: `/tmp/vex-structure-final-check.log` and `/tmp/vex-structure-final-build.log`. These checks do not replace the live Worker, authenticated vendor ACP and packaged Electron verification listed above.

## Backend libraries and utilities

Approved after the structure phase; the user explicitly deferred frontend changes.

- Moved domain-independent core helpers to `src/utils`; backend consumers use explicit `utils/*` subpaths.
- Kept `shared/guards` and `shared/errors` export aliases because desktop/site callers still use them. They resolve to the same implementations, covered by identity tests. Removed the unused `shared/json` alias; text helpers remain internal.
- Consolidated identical BotAgent/RunnerHub UTF-8 text hashing in `utils/hash`. Skill byte hashing, random credential generation and secret comparison retain their distinct contracts.
- Moved the shared Durable Object migration runner to `server/src/lib/sqlite/migrations`. Schema histories and SQL are unchanged. Tests cover order, ledger updates, idempotence and atomic rollback/retry.
- Added utility contract tests without changing existing JSON conversion semantics; circular in-memory objects accepted by its schema are not guaranteed to stringify.
- Snapshot comparison verified all 665 pre-existing desktop/site files unchanged during this pass, with no added/deleted files in those trees. Frontend library organization remains deferred.

Verification (2026-11-17):

- `VEX_TEST_RUNTIME_INSTALL=1 bun run check` — exit 0; 1131 tests passed.
- `bun run build` — exit 0; existing desktop bundle-size warnings remain.
- `bun install --frozen-lockfile` and `git diff --check` — exit 0.
- Focused utility/migration tests, backend typechecks and lint passed before aggregate verification.
- Five packages remain; explicit workspace imports and export targets resolve.

Logs: `/tmp/vex-utilities-final-check.log` and `/tmp/vex-utilities-final-build.log`. This pass and the prior structure changes were committed as `9e260d6`; no push or deployment was performed.

## Local runtime and recovery pass

Approved after `9e260d6`, with frontend work deferred and verification explicitly local-only.

- Shared Workers AI generation now has one private implementation; existing public generation functions retain their models, purposes, token budgets and whitespace behavior.
- Failed BotAgent closure retains the exact turn/outcome/time for explicit queue resume. Recovery retries only durable closure, not engine or memory effects. Pending closure blocks direct/background admission, steering and automatic retries. Restart still uses the existing open-turn interruption path.
- Added opt-in real Worker auth/storage/WebSocket/eviction checks with synthetic credentials and denied outbound requests. These exercise UserHub eviction, not BotAgent fault recovery across eviction or production hibernation.
- Added installed-adapter ACP startup checks under Node and packaged Electron with isolated homes, denied filesystem/network access and initialize-only requests. Review fixes narrowed runtime file grants and added signal-driven process cleanup.
- Retained separate runner setup and adapter shutdown implementations: Windows tree termination and POSIX graceful adapter shutdown have distinct policies; their common signal call does not justify another abstraction.

Verification (2026-11-17):

- `bun test packages/engines/src packages/runner/src` — exit 0; 74 passed.
- `bun run --filter @vex/engines --filter @vex/runner typecheck` — exit 0.
- Runner startup commands documented in `packages/runner/README.md` — exit 0 for both Node and unpacked Electron, with both installed adapters negotiating ACP. Electron task-inspection warnings are expected under the sandbox.
- Local unpacked desktop packaging and `codesign --verify --deep --strict apps/desktop/release/mac-arm64/Vex.app` passed. This is not desktop UI, IPC or distribution sign-off.
- Before overlapping edits: 22 BotAgent tests and eight Worker runtime groups passed, with zero outbound Worker requests or background errors. Scoped lint/format/type checks passed.

A concurrent coding session then changed BotAgent execution, the runtime socket helper and frontend files. The user chose to keep both sessions running. Those changes were preserved; final whole-checkout/API verification is deferred until overlapping writes settle. This pass made no frontend source edits, live vendor calls, deployments, commits or pushes.

Logs: `/tmp/vex-runtime-final-packages-tests.log`, `/tmp/vex-runtime-final-packages-types.log`, `/tmp/vex-acp-startup-node.log`, `/tmp/vex-acp-startup-electron.log`, `/tmp/vex-packaged-runtime-build.log`.
