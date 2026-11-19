# @vex/server

Persistence and server-side domain workflows. Cloudflare entry points and Durable Objects compose these modules; a domain folder does not change the authoritative owner of its data. See [architecture](../../docs/architecture.md) and [runtime constraints](../../docs/constraints.md).

## Public modules

Import explicit domain subpaths, such as `@vex/server/memory/commit`. [package.json](package.json) owns the export allowlist. Browser callers use schemas and decisions from `@vex/core`, never this package.

| Domain                                          | Responsibility and entry points                                                                                                                                                                                                            |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `database`                                      | D1 schemas, DO row schemas and immutable owner-specific migration history                                                                                                                                                                  |
| `analytics`                                     | The optional PlanetScale turn ledger (`store`, `activity`) and PostHog product events (`posthog`)                                                                                                                                          |
| `auth`, `vault`                                 | Sessions, authorization effects, welcome rate limits (`auth/welcome-limit`), signed runner pairing tokens (`auth/pair-token`), sealed credentials and key derivation                                                                       |
| `entitlement`                                   | Whop membership and payment reads, buyer invitation provenance, and access through the paid term                                                                                                                                           |
| `usage`                                         | D1 monthly turn admission and token accounting (`monthly-turns`), separate from provider limits and Jev bursts                                                                                                                             |
| `chat`                                          | Atomic event/projection writes (`event-store`), thread CRUD (`thread-store`), history reads (`history-store`), card reads (`card-queries`), permission consents and audits (`permission-store`), attachment cells and conversation indexes |
| `engines`                                       | Engine-owned CLI session cursors and persona hashes (`engines/session-store`)                                                                                                                                                              |
| `memory`                                        | Archive-aware saves and revision-checked staged commits (`commit`), history, search, staging and storage                                                                                                                                   |
| `desk`, `inbox`                                 | UserHub Desk persistence (`desk/store`); Inbox projections read from each BotAgent (`inbox/bot-projection`)                                                                                                                                |
| `connectors/mcp`, `connectors/native`           | Connector OAuth/grants and native connector execution                                                                                                                                                                                      |
| `plugins`                                       | The Composio client: pinned requests over a replaceable transport, responses parsed at the boundary                                                                                                                                        |
| `mcp`, `tools`                                  | External MCP ingress (`mcp/mcp-tools`); bot tool dispatch, executor gateway (`tools/gateway`) and HTTP effects                                                                                                                             |
| `jev`                                           | Greeting/avatar workflows (`utilities`) and atomic allowance claims (`budget-store`); model execution remains injected                                                                                                                     |
| `projects`                                      | Project rosters and chat execution bindings                                                                                                                                                                                                |
| `routines`, `triggers`, `commitments`, `notify` | Automation persistence, webhook verification and notification outbox                                                                                                                                                                       |
| `attachments`, `browser`                        | R2 content, browser execution, URL/DNS checks and cleanup                                                                                                                                                                                  |
| `skills`, `templates`, `vector`                 | Skill fetching, template persistence and setup orchestration                                                                                                                                                                               |

[Domain guides](docs) document storage semantics and integration caveats. Tool dispatch and turn lifecycle share `memory/commit` without importing each other. Event insertion and message/card projections stay in one transaction; branch copying continues to use that write path rather than duplicating projection logic.

## Database migrations

[Database guide](docs/database.md) owns schema details. D1 migrations remain in [migrations](migrations); [drizzle.config.ts](drizzle.config.ts) targets only D1 schemas. Worker deployment and migration application remain in `apps/api`; its Wrangler binding points here. DO migrations remain ordered in their owning database modules; `lib/sqlite/migrations` applies pending versions atomically. Folder moves do not alter SQL, migration order or storage identities.

## Verification

`bun run typecheck` checks Worker production code separately from Bun tests. `bun test` includes SQLite-backed store tests and Miniflare usage-accounting tests. These do not establish full deployed Durable Object, socket or restart behavior.
