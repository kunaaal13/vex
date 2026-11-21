# @vex/engines

Provider and ACP execution shared by cloud orchestration and the local runner. Pure engine metadata, request/tool contracts, ACP translation and funding decisions live in `@vex/core/engines/*`; they do not import these execution modules.

Source folders follow execution seams: `api/` holds provider drivers and model catalogs, `acp/` holds portable CLI execution, checkpoints and subscription usage, `jev/` holds TypeSafe utilities, `guard/` holds the permission guard's HTTP client, and `generation/` holds model-backed text generation. Public subpath names stay independent of these internal folders.

## Public entry points

| Subpath                                                   | Responsibility                                                                                                                                                     |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `acp-client`                                              | ACP sessions, permission callbacks, streaming, cancellation (every pre-prompt request bounded and stoppable) and delivery reconciliation                           |
| `checkpoints`                                             | Git checkpoint operations through the host's injected executor; nested repositories reported as `uncovered`, shadow repositories packed once loose objects pile up |
| `run-engine`                                              | Provider dispatch for API engines                                                                                                                                  |
| `model-lists`, `models-dev`                               | Live model catalog acquisition and caching                                                                                                                         |
| `permission-review`                                       | Permission review: TypeSafe Jev Noul questions, Workers AI text fallback and the conversational classifier                                                         |
| `auto-guard-endpoint`                                     | HTTP client for the `auto-200m-2` guard endpoint, injected into the permission gate as `endpoint`                                                                  |
| `review-gen`                                              | Bounded, tool-free OpenCode Go generation for GitHub review passes                                                                                                 |
| `plan-usage-fetch`                                        | Vendor usage inspection without independent credential refresh                                                                                                     |
| `orb-choice`, `greeting-context`                          | Bounded Jev avatar and contextual-greeting operations                                                                                                              |
| `role-gen`, `next-prompt-gen`, `title-gen`, `summary-gen` | Model-backed generation operations                                                                                                                                 |

The exact public allowlist is in [package.json](package.json). Provider drivers, SDK construction and Worker binding types are internal. There is no root barrel; consuming a portable ACP module must not pull in a Worker provider driver.

## Funding and ownership

Core funding policy selects platform-first bounded utilities and BYOK-only high-volume work. UserHub owns per-account admission; [server Jev workflows](../server/src/jev/utilities.ts) coordinate key selection, allowance claims and fallback. Keep model request construction here, and persisted quotas and credentials with their authoritative owner.

[Runtime constraints](../../docs/constraints.md) govern CLI credentials, cancellation and delivery. [Deferred runtime work](../../docs/cross-cuttings.md#engines-and-sandbox-check-on-the-next-deploy) records hosted sandbox limits; module relocation does not resolve them.

## Verification

`bun run typecheck` separates production bindings from Bun tests. `bun test` exercises adapters and generation contracts with injected model/transport effects. It does not call paid models or prove hosted vendor compatibility.
