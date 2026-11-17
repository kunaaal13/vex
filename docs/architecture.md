# Architecture

A map of ownership and code entry points. Read [constraints](constraints.md) for cross-boundary rules, [interface](interface.md) for product UI decisions and [cross-cuttings](cross-cuttings.md) for unresolved work. Schemas, signatures and limits stay in code; package READMEs own export documentation.

## Runtime and ownership

The Electron app hosts the React renderer and local runner. One Cloudflare Worker serves the Hono API, agent sockets, MCP and browser handoff pages. Pure domain code and shared contracts live in `packages/core`; persistence and server effects live in `packages/server`. `packages/engines` and `packages/runner` own execution adapters; `packages/test-support` is development-only. Worker routes and Durable Objects compose these modules.

| Owner                           | Authoritative responsibility                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| D1                              | Identity, membership, limits, monthly usage and published bot templates                                                                                |
| UserHub — per user              | Bot/project/room rosters, shared configuration and memory, credentials, MCP, skills, commitments, Desk, notifications and Jev utility burst allowances |
| BotAgent — `<userId>:<botId>`   | Threads, turns, events/projections, bot memory/secrets, rules, routines, webhooks and chat execution bindings                                          |
| RoomAgent — `<userId>:<roomId>` | Room messages and deduplication; member bots execute in their own BotAgents                                                                            |
| RunnerHub — per user            | Runner pairing, connections and turn delivery/reconciliation                                                                                           |
| Sandbox — per user              | Cloud container and CLI lifecycle                                                                                                                      |
| R2                              | User-scoped attachments, bot files and conversion data                                                                                                 |
| OAUTH_KV                        | MCP OAuth state, connector callback routing and desktop handoff tickets                                                                                |
| Local filesystem                | User projects, bot workspaces, checkpoints and vendor logins                                                                                           |

UserHub owns per-account utility abuse budgets. The desktop's `features/contextual-greetings` owns short-lived greeting classifications and session cleanup. The shared [TypeSafe funding policy](../packages/core/src/engines/typesafe-key.ts) keeps bounded utilities platform-first and high-volume work on BYOK; the [engines README](../packages/engines/README.md) documents its exports.

Indexes and executor copies are not new authoritative owners. The bot event log cannot reconstruct an arbitrary local checkout.

The public waitlist is separate from the app backend: `apps/site` builds the site served by Worker `vex-site`, with its own D1 `vex-waitlist`. Worker `vex-retired` handles the retired app/API hosts. [Site setup and deployment](../apps/site/README.md) owns route, migration, privacy and rollback details; [site Worker](../apps/site/worker/index.ts) owns request handling.

## Sources for changes

| Changing                                                | Start here                                                                                                                                                                                                       |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Request routing, auth, MCP entry or browser handoff     | [Worker entry](../apps/api/server/entry.ts), [API registration](../apps/api/server/api/app.ts), [server pages](../apps/api/server/pages.ts), [auth](../packages/server/docs/auth.md)                             |
| Schemas, migrations or deployment bindings              | [Database](../packages/server/docs/database.md), [Wrangler](../apps/api/wrangler.jsonc)                                                                                                                          |
| Turns, queues, replay, memory or collaboration          | [BotAgent orchestration](../apps/api/server/durable-objects/bot-agent), [chat](../packages/server/docs/chat.md)                                                                                                  |
| API/CLI engine dispatch                                 | [Turn dispatch](../apps/api/server/durable-objects/bot-agent/turns.ts), [engines](../packages/engines/README.md)                                                                                                 |
| Tools, approvals, connectors or browser                 | [Tool dispatch](../apps/api/server/durable-objects/bot-agent/tools.ts), [tools](../packages/server/docs/tools.md), [rules](../packages/core/docs/rules.md), [browser](../packages/server/docs/browser.md)        |
| User-wide configuration, skills, commitments or notices | [UserHub](../apps/api/server/durable-objects/user-hub.ts), [skills](../packages/server/docs/skills.md), [commitments](../packages/server/docs/commitments.md), [notify](../packages/server/docs/notify.md)       |
| Files, credentials or frame isolation                   | [Attachments](../packages/server/docs/attachments.md), [vault](../packages/server/docs/vault.md)                                                                                                                 |
| Background work                                         | [Routines](../packages/server/docs/routines.md), [triggers](../packages/server/docs/triggers.md)                                                                                                                 |
| Cloud execution or runner/project behavior              | [Sandbox](../apps/api/server/durable-objects/sandbox.ts), [RunnerHub](../apps/api/server/durable-objects/runner-hub.ts), [runner](../packages/runner/README.md), [projects](../packages/server/docs/projects.md) |
| Cross-process messages                                  | [Protocol](../packages/core/docs/protocol.md)                                                                                                                                                                    |
| Jev decision calls or key policy                        | [engines](../packages/engines/README.md), [UserHub Jev methods](../apps/api/server/durable-objects/user-hub.ts)                                                                                                  |
| Desktop shell or renderer state                         | [Desktop](../apps/desktop/README.md), [renderer API/state modules](../apps/desktop/src/renderer/shared/api)                                                                                                      |

Bot avatar allocation and compatible saved identities live in [protocol bot avatars](../packages/core/src/protocol/bot-avatars.ts); [avatar frames](../apps/desktop/src/renderer/shared/lib/avatar-frame.ts) dispatch classic orbs and the approved [Bloom/Signal sculptures](../apps/desktop/src/renderer/shared/lib/avatar-sculptures.ts). New Content Assistant and Data Assistant templates prefer Bloom and Signal respectively; existing bots retain their saved avatars.

Update this map when ownership or entry points change. Put behavioral constraints in one place, not another implementation walkthrough here.
