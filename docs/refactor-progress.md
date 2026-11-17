# Package consolidation

Execution record for the approved refactor on `refactor/package-consolidation`. Current ownership is in [architecture](architecture.md); [constraints](constraints.md) remain binding.

## Baseline and decisions

Starting commit: `887827e` (2026-11-17). The worktree was clean. `bun run check`, `bun run build` and `git diff --check` exited 0. Existing lint warnings and desktop bundle-size warnings are not new failures.

- Keep four applications and five packages: `core`, `server`, `engines`, `runner`, `test-support`.
- Keep domain folders and explicit subpath exports; no root barrels or forwarding packages.
- Preserve D1/DO ownership, persisted identities, protocol compatibility and security semantics.
- Dependency review is manual by user decision. No dependency-cruiser or replacement analyzer.
- GitHub CI is excluded by user decision. Verification runs locally.
- No refactor commits, pushes, deployments or storage migrations have been performed.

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
