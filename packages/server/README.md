# @vex/server

Persistence and server-side domain workflows. Cloudflare entry points and Durable Objects compose these modules; moving a module here does not change the authoritative owner of its data. See [architecture](../../docs/architecture.md) and [runtime constraints](../../docs/constraints.md).

## Public modules

Import explicit subpaths, such as `@vex/server/chat/event-store`. [package.json](package.json) owns the export allowlist. Browser callers use contracts and pure decisions from `@vex/core`, never this package.

| Domain                                          | Responsibility                                                                                                           |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `database`                                      | D1 schemas, DO row schemas and immutable migration history                                                               |
| `auth`, `vault`                                 | Sessions, authorization effects, sealed credentials and key derivation                                                   |
| `chat`, `projects`                              | Event/projection persistence, histories, project bindings and indexes                                                    |
| `routines`, `triggers`, `commitments`, `notify` | Automation persistence, webhook verification and notification outbox                                                     |
| `tools`                                         | Tool execution, connector grants, memory persistence and HTTP effects                                                    |
| `attachments`, `browser`                        | R2 content, browser execution, URL/DNS checks and cleanup                                                                |
| `engines`                                       | Jev utility workflows (`jev-utilities`) and atomic allowance claims (`utility-budget`); model execution remains injected |
| `skills`, `templates`, `vector`                 | Skill fetching, template persistence and setup orchestration                                                             |

[Domain guides](docs) document storage semantics and integration caveats. `tools/memory-commit` owns archive-aware saves and revision-checked staged commits; tool dispatch and turn lifecycle share it without importing each other.

## Database migrations

[Database guide](docs/database.md) owns schema details. D1 migrations remain in [migrations](migrations); [drizzle.config.ts](drizzle.config.ts) targets only D1 schemas. Worker deployment and migration application remain in `apps/api`; its Wrangler binding points here. DO migrations remain ordered in their owning database modules. This consolidation changes paths, not SQL or storage identities.

## Verification

`bun run typecheck` checks Worker production code separately from Bun tests. `bun test` includes SQLite-backed store tests and the Miniflare usage-accounting tests. These do not establish full deployed Durable Object, socket or restart behavior.
