# @vex/core

Runtime-independent schemas and domain decisions shared by the Worker, renderer and runner. No database, network, process or filesystem access belongs here. WebCrypto content hashing is deterministic; browser scripts stored as strings do not execute in this package.

## Public modules

Import explicit domain subpaths, such as `@vex/core/memory/rules`. [package.json](package.json) owns the export allowlist; unlisted files are implementation details. There is no root barrel. Domain schemas live beside their decisions; `protocol/hub-socket` and `protocol/bot-socket` own transport envelopes only. Domain code imports the owning schemas directly.

| Domain                                          | Responsibility and entry points                                                                                                                                                                                   |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `brand`                                         | Vex's mark as static SVG (`mark`) for pages that cannot mount the live avatar                                                                                                                                     |
| `bots`                                          | Saved avatar identities (`avatars`), bot inputs (`schema`) and role prompts                                                                                                                                       |
| `chat`, `rooms`                                 | Events, replay, messages, context, conversation schemas and collaboration decisions; `chat/tags`, `chat/tool-input` adapt model-facing/logged inputs, `chat/reply-text` keeps machine output out of a reply       |
| `rules`                                         | Permission gate: classification, proposal hashing, standing rules, `auto-200m-2` and Cloud Guardian review, conversational consent, rule binding (`rules/bind`), and the decision table                           |
| `engines`                                       | Portable execution contracts, the Connections catalog (`engines/connections`), provider presets and pinned URLs, the custom endpoint schema, ACP translation, delivery identity, login and provider-limit schemas |
| `jev`                                           | Decision questions, funding policy, burst budget and greeting schemas; no model execution                                                                                                                         |
| `memory`                                        | File identities (`files`), revision schemas, archive/redaction rules and review decisions                                                                                                                         |
| `desk`, `inbox`                                 | Account-wide Desk cards and cross-chat Inbox projections; persistence ownership stays with the corresponding DO                                                                                                   |
| `connectors/mcp`, `connectors/native`           | MCP directory/catalog/OAuth data and native connector definitions/formatting                                                                                                                                      |
| `plugins`                                       | Composio catalog and REST contracts, and Obsidian vault grants and runner actions                                                                                                                                 |
| `tools`                                         | Tool registration, argument adaptation and tool-loop decisions; memory and connectors own the capabilities behind them                                                                                            |
| `analytics`                                     | The time-bounded browser session ID used for site and sign-in attribution.                                                                                                                                        |
| `auth`, `usage`, `vault`                        | Identity decisions/roles, account-limit contracts and credential schemas/redaction                                                                                                                                |
| `attachments`, `browser`                        | File schemas/content/frame validation and browser snapshots/sanitization                                                                                                                                          |
| `projects`                                      | Placement, teams, paths, worktrees and project schemas                                                                                                                                                            |
| `routines`, `triggers`, `commitments`, `notify` | Scheduling, automation definitions, commitment reports and notification decisions                                                                                                                                 |
| `skills`, `templates`, `vector`                 | Skill reading/import definitions, templates and setup decisions                                                                                                                                                   |
| `protocol`, `utils`                             | Cross-process envelopes/desktop and runner transport, permission schemas; JSON and small shared primitives                                                                                                        |

[Domain guides](docs) and [server domain guides](../server/docs) describe behavior spanning pure logic and effects. Persistence row conversion stays with server storage rather than introducing core-to-server type imports. Account monthly allowances, Jev utility bursts and provider usage limits remain separate policies.

## Verification

`bun run typecheck` checks production code without Bun globals, then tests with Bun types. `bun test` exercises pure policies and projections. Browser bundling is an additional check for accidental runtime imports; dependency review is manual, not enforced by a dependency analyzer.

## Shared utilities

`utils/guards`, `utils/errors`, `utils/failure`, `utils/json` and `utils/hash` are domain-independent entry points; text formatting remains an internal utility. Keep product rules in their domains. The existing `shared/guards`, `shared/errors` and `shared/failure` export names point directly to the same implementations so the deferred frontend pass requires no edits now. There is no forwarding implementation or root barrel.
