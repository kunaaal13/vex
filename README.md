# Vex

A personal team of AI bots in a desktop app, backed by Cloudflare. Each user owns a roster of bots with their own roles, models, memory, tools and routines. Bots run on API models (Workers AI, your own keys) or your Codex or Claude Code subscription through the unmodified vendor CLI. Vector is the setup bot that builds and configures the team through conversation.

A bot keeps its identity across chats and engines. Rooms bring several bots into one conversation; the Inbox collects approvals, findings and commitments. Projects bind chats to folders or worktrees on your computers. Connections and skills are shared with selected bots, while accounts and work remain user-owned.

## Vocabulary

Interface copy uses these words, in sentence case. Code identifiers may keep older names (`runner`).

- **Bot**: a member of the user's team, never "assistant". **New bot** is the entry point everywhere; **Create bot** is only the new-bot form's submit button.
- **Computer**: a machine bots run on, never "runner" in copy. A **Vex cloud computer** is the hosted one; **this Vex** is the user's workspace.
- **Commitment**: something the Inbox tracks for the user (its filter tab is Commitments).

## Features

### Make a bot

Give it a face, a name and a role, or have Vector build it for you.

### Chat with a bot on a project

Bots run Codex or Claude Code against your project and show what they changed.

### Connectors

Connect your apps once, then turn each on for the bots that should use it.

### Appearance

Theme colors, presets and app icons.

## Development

### Desktop with the hosted API

Use this path for desktop and renderer changes. Sign in with a Vex account that has access to the hosted app. This path needs no local Worker or Worker secrets.

```sh
bun install
VEX_URL=https://app.tryvex.cc bun run desktop
```

### Local Worker

Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars`. Set `OWNER_EMAIL`, `WORKOS_CLIENT_ID`,
`WORKOS_API_KEY`, `WORKOS_COOKIE_PASSWORD`, `MASTER_KEY`, and `GATEWAY_SECRET`. Use the WorkOS
Staging environment and follow its [local setup](docs/workos.md#local-setup) for credentials and D1
migrations. The template describes the optional feature settings. Sign in as `OWNER_EMAIL` to create
the first owner, or use an invitation from an owner.

```sh
bun install
bun run build    # writes the app page into apps/api/web, which the Worker serves
bun run dev      # API Worker and app page on http://localhost:3000
bun run desktop  # desktop app, pointed at the local API
bun run check    # format, lint, typecheck and tests
bun run shots    # every app screen in light and dark, offscreen (apps/desktop/screenshots)
```

The page is a build artifact: `bun run build` writes the renderer into `apps/api/web`, which is gitignored, so a fresh clone answers the API but serves no page until it runs, and a rebuild is what a page change needs. `bun run dev` serves whatever build it finds.

Cloud CLI turns need a sandbox container, and `wrangler.jsonc` carries no `containers` block while the beta runs every cloud turn on Workers AI, so the Sandbox answers that it has no container binding. Adding the block back, and Docker to build its image, is what testing CLI engines in the cloud takes.

After changing Worker bindings or required secrets, regenerate types with `bun run --filter @vex/api cf-typegen` and commit the generated file; the API typecheck fails while it is stale. The generator reads secret names from `apps/api/wrangler-types.vars`, not your `.dev.vars`. D1 schema migrations and Wrangler Durable Object class migrations are separate deployment steps, and each D1 migration must stay backward compatible with the Worker already running ([data](docs/data.md#schema-changes-ship-before-the-code-that-needs-them)). Production deploys run from the release workflow; `bun run deploy` refuses unless `VEX_LOCAL_DEPLOY=1` is set for a break-glass deploy. [WorkOS setup](docs/workos.md#production) has the deploy command and the resources it expects.

Avatar selection and contextual greetings use the optional `TYPESAFE_API_KEY` Worker secret. Set it locally in `.dev.vars`; for production run `bunx wrangler secret put TYPESAFE_API_KEY` from `apps/api` against the intended account. Never put the key in Wrangler `vars`. Missing platform credentials use an existing TypeSafe BYOK key, otherwise local fallbacks remain available. TypeSafe BYOK configuration is shown only in Advanced Mode.

Contextual greetings are switched on by the code-level `GREETING_JEV_ENABLED` in `@vex/core/jev/greeting-schema`, not a UI setting. They send only an accepted home request (up to 2,000 characters, not attachments or chat history) to TypeSafe. The desktop keeps only its category and gentle-tone flag for up to six hours and clears them on sign-out. Automated checks cover policy and privacy behavior, not the model's greeting quality.

See [architecture](docs/architecture.md) for ownership and source entry points, [constraints](docs/constraints.md) for non-obvious boundary rules, and [interface](docs/interface.md) for UI decisions. Desktop testing and packaging notes live in [its README](apps/desktop/README.md).
