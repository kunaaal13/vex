# Architecture

A map of ownership and code entry points. Read [constraints](constraints.md) for cross-boundary rules, [interface](interface.md) for product UI decisions and [cross-cuttings](cross-cuttings.md) for unresolved work. Schemas, signatures and limits stay in code; package READMEs own export documentation.

## Runtime and ownership

The Electron app hosts the React renderer and local runner, and the same renderer is built to static files that the Cloudflare Worker serves, so the product runs in a browser as well as in a window. One Cloudflare Worker serves that page, the Hono API, agent sockets, MCP and browser handoff pages, all on one origin. Pure domain code and shared contracts live in `packages/core`; persistence and server effects live in `packages/server`. `packages/engines` and `packages/runner` own execution adapters; `packages/test-support` is development-only. Worker routes and Durable Objects compose these modules. Domain schemas live beside their policies; `core/protocol` holds transport envelopes. Durable Object facades retain their RPC and scheduled callback names, with owner-local workflows beneath them.

| Owner                           | Authoritative responsibility                                                                                                                                                 |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| D1                              | Identity, membership, limits, monthly usage and published bot templates                                                                                                      |
| UserHub — per user              | Bot/project/room rosters, shared configuration and memory, standing permissions, credentials, MCP, skills, commitments, Desk, notifications and Jev utility burst allowances |
| BotAgent — `<userId>:<botId>`   | Threads, turns, events/projections, pending consents, permission audits, bot memory/secrets, routines, webhooks and chat execution bindings                                  |
| RoomAgent — `<userId>:<roomId>` | Room messages and deduplication; member bots execute in their own BotAgents                                                                                                  |
| RunnerHub — per user            | Runner pairing, connections, optional `guard` (`auto-200m-2`) dispatch on a paired runner, and turn delivery/reconciliation                                                  |
| Sandbox — per user              | Cloud container and CLI lifecycle                                                                                                                                            |
| R2                              | User-scoped attachments, bot files and conversion data                                                                                                                       |
| OAUTH_KV                        | MCP OAuth state, connector callback routing                                                                                                                                  |
| Local filesystem                | User projects, bot workspaces, checkpoints and vendor logins                                                                                                                 |

UserHub owns per-account utility abuse budgets. The desktop's `features/contextual-greetings` owns short-lived greeting classifications and session cleanup. The shared [TypeSafe funding policy](../packages/core/src/jev/key.ts) keeps bounded utilities platform-first and high-volume work on BYOK; the [engines README](../packages/engines/README.md) documents its exports.

Indexes and executor copies are not new authoritative owners. The bot event log cannot reconstruct an arbitrary local checkout.

Domain-independent primitives live in `packages/core/src/utils`; reusable Worker storage infrastructure lives in `packages/server/src/lib/sqlite`. Domain schemas and migration histories stay with their existing owners. The frontend keeps its current `shared/lib` organization; its existing core guard/error imports remain supported.

`vex-site` serves the public site from `apps/site`. `vex-api` serves the product on `app.tryvex.cc`. `vex-retired` answers the former API host. See [site setup and deployment](../apps/site/README.md).

The [landing Worker](../apps/site/worker/index.ts) asks the API's private `LandingSession` entrypoint
about returning browsers before it serves the homepage. The [onboarding route](../apps/desktop/src/renderer/routes/_authed/onboarding.tsx)
uses the signed-in account's setup state and opens automatically only from the app home route.

## Sources for changes

| Changing | Start here |
| Request routing, auth, MCP entry or browser handoff | [Worker entry](../apps/api/server/entry.ts), [API registration](../apps/api/server/api/app.ts), [HTTP transports](../apps/api/server/transport), [route domains](../apps/api/server/api/routes), [server pages](../apps/api/server/pages/pages.ts), [auth](../packages/server/docs/auth.md) |
| The page the Worker serves, or what a deploy ships | [Web build](../apps/api/scripts/build-web.ts), [deploy config](../apps/api/scripts/deploy-config.ts), [Wrangler assets](../apps/api/wrangler.jsonc), [WorkOS host and deploy](../docs/workos.md) |
| Buying in, purchase checks or the welcome page | [welcome page](../apps/api/server/auth/welcome.ts), [Whop entitlement](../packages/server/src/entitlement/whop.ts), [auth](../packages/server/docs/auth.md) |
| Product analytics and session replay | [Data and configuration](data.md#product-analytics), [Worker capture](../packages/server/src/analytics/posthog.ts), [Site](../apps/site/src/analytics.ts), [App renderer](../apps/desktop/src/renderer/app/analytics/app-analytics.ts) |
| Schemas, migrations or deployment bindings | [Database](../packages/server/docs/database.md), [data tiering](data.md), [Wrangler](../apps/api/wrangler.jsonc) |
| Turns, queues, replay, memory or collaboration | [BotAgent orchestration](../apps/api/server/durable-objects/bot-agent), [chat](../packages/server/docs/chat.md) |
| Provider presets, pinned base URLs or a new provider | [providers](providers.md), [presets](../packages/core/src/engines/presets.ts), [custom endpoint](../packages/core/src/engines/custom-provider.ts) |
| Apps reached through Composio, plugin rows or Connect Links | [plugins](plugins.md), [plugin catalog](../packages/core/src/plugins/catalog.ts), [Composio requests](../packages/core/src/plugins/composio.ts), [hub workflow](../apps/api/server/durable-objects/user-hub/plugins.ts) |
| API/CLI engine dispatch | [Turn dispatch and fallback selection](../apps/api/server/durable-objects/bot-agent/execution/turns.ts), [attempt outcomes](../apps/api/server/durable-objects/bot-agent/execution/attempt.ts), [engines](../packages/engines/README.md) |
| Tools, permissions, connectors or browser | [Tool dispatch](../apps/api/server/durable-objects/bot-agent/tools/dispatch.ts), [bot permissions](../apps/api/server/durable-objects/bot-agent/permissions.ts), [connector settings routes](../apps/api/server/api/reads.ts), [tools](../packages/server/docs/tools.md), [rules](../packages/core/docs/rules.md), [browser](../packages/server/docs/browser.md) |
| User-wide configuration, skills, commitments or notices | [UserHub facade](../apps/api/server/durable-objects/user-hub.ts), [account workflows](../apps/api/server/durable-objects/user-hub), [skills](../packages/server/docs/skills.md), [commitments](../packages/server/docs/commitments.md), [notify](../packages/server/docs/notify.md) |
| Files, credentials or frame isolation | [Attachments](../packages/server/docs/attachments.md), [vault](../packages/server/docs/vault.md) |
| Separate provider custody | [Provider vault Worker and trust boundaries](../apps/vault/README.md) |
| Background work | [Routines](../packages/server/docs/routines.md), [triggers](../packages/server/docs/triggers.md) |
| Cloud execution or runner/project behavior | [Sandbox runtime](../apps/api/server/durable-objects/sandbox), [RunnerHub runtime](../apps/api/server/durable-objects/runner-hub), [runner](../packages/runner/README.md), [projects](../packages/server/docs/projects.md) |
| Project GitHub reviews and CI status | [App installation and verification](github-automation.md), [webhook](../apps/api/server/transport/github-webhook.ts), [review dispatch](../apps/api/server/github/reviews.ts), [CI check publisher](../apps/api/server/github/ci.ts) |
| Obsidian vaults | [Vault access and sync](plugins.md#obsidian), [UserHub grants](../apps/api/server/durable-objects/user-hub/obsidian.ts), [runner file actions](../packages/runner/src/obsidian.ts) |
| Pairing and installing a computer | [Runner CLI and installers](../apps/runner/README.md), [Worker runner routes](../apps/api/server/transport/runner.ts) |
| Private InstaBox pilot | [Pilot turn lifecycle](../apps/api/server/durable-objects/runner-hub/pilot.ts), [the machine's turn claim](../apps/api/server/durable-objects/runner-hub/reservation.ts), [InstaBox machine API](../apps/api/server/durable-objects/runner-hub/instabox.ts), [state machine and setup](../apps/runner/README.md#private-instabox-pilot) |
| Vex cloud computer | [Subscriber machine lifecycle](../apps/api/server/durable-objects/runner-hub/managed-computer.ts), [InstaBox provisioning](../apps/api/server/durable-objects/runner-hub/managed-instabox.ts), [operator setup](../apps/runner/README.md#vex-cloud-computers) |
| Permission model, consent and invariants | [permissions](permissions.md) |
| Cross-process messages | [Protocol](../packages/core/docs/protocol.md) |
| Jev decision calls or key policy | [engines](../packages/engines/README.md), [UserHub bot utilities](../apps/api/server/durable-objects/user-hub/bots.ts) |
| Desktop shell or renderer state | [Desktop](../apps/desktop/README.md), [renderer transports](../apps/desktop/src/renderer/shared/api), [bot chat model](../apps/desktop/src/renderer/entities/thread), [room model](../apps/desktop/src/renderer/entities/room) |
| Transcript windowing | [Transcript rows](../apps/desktop/src/renderer/pages/chat/ui/transcript-rows.tsx) |

Bot avatar allocation and compatible saved identities live in [bot avatar policies](../packages/core/src/bots/avatars.ts); [avatar frames](../apps/desktop/src/renderer/shared/lib/avatar-frame.ts) dispatch classic orbs and the approved [Bloom/Signal sculptures](../apps/desktop/src/renderer/shared/lib/avatar-sculptures.ts). New Content Assistant and Data Assistant templates prefer Bloom and Signal respectively; existing bots retain their saved avatars.

Update this map when ownership or entry points change. Put behavioral constraints in one place, not another implementation walkthrough here.
