# @vex/core

Runtime-independent contracts and domain decisions shared by the Worker, renderer and runner. No database, network, process or filesystem access belongs here. WebCrypto content hashing is deterministic; browser scripts stored as strings do not execute in this package.

## Public modules

Import explicit subpaths, such as `@vex/core/chat/messages`. [package.json](package.json) is the public export allowlist; unlisted files are implementation details. There is no root barrel.

| Domain                                          | Responsibility                                                                                                               |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `protocol`                                      | Cross-process schemas, identities, compatibility normalization and membership roles                                          |
| `chat`, `rooms`                                 | Event projections, context, history decisions, collaboration policy and normalized attempt failures (`chat/attempt-failure`) |
| `rules`                                         | Rule precedence and shared approval dispositions (`rules/decide`, `rules/approval`)                                          |
| `engines`                                       | Portable engine contracts, metadata, ACP translation and funding/budget decisions                                            |
| `projects`                                      | Placement, team, path and worktree naming decisions                                                                          |
| `routines`, `triggers`, `commitments`, `notify` | Scheduling, automation definitions and notification decisions                                                                |
| `tools`, `browser`                              | Tool definitions, approval inputs, browser snapshots and sanitization                                                        |
| `attachments`                                   | File metadata, content representations and frame validation                                                                  |
| `skills`, `templates`, `vector`                 | Skill/template definitions and setup decisions                                                                               |
| `auth`, `vault`, `shared`                       | Identity decisions, pure redaction and small shared primitives                                                               |

The existing domain guides in [docs](docs) and [server domain guides](../server/docs) describe behavior that spans pure logic and effects. Persistence row conversion stays with server storage rather than introducing core-to-server type imports.

## Verification

`bun run typecheck` checks production code without Bun globals, then tests with Bun types. `bun test` exercises pure policies and projections. Browser bundling is a useful additional check for accidental runtime imports; dependency review is manual, not enforced by a dependency analyzer.
