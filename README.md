# Vex

A personal team of AI bots in a desktop app, backed by Cloudflare. Each user owns a roster of bots with their own roles, models, memory, tools and routines. Bots run on API models (Workers AI, your own keys) or your Codex or Claude Code subscription through the unmodified vendor CLI. Vector is the setup bot that builds and configures the team through conversation.

A bot keeps its identity across chats and engines. Rooms bring several bots into one conversation; the Inbox collects approvals, findings and commitments. Projects bind chats to folders or worktrees on your runners. Connections and skills are shared with selected bots, while accounts and work remain user-owned.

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

Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` and fill in its local secrets before
starting the Worker. The optional **Continue as local dev** button uses the email in
`apps/desktop/src/renderer/shared/auth/dev-sign-in.ts`; `OWNER_EMAIL` must match it on a fresh local
database. Otherwise use the normal sign-in flow. The dev sign-in route is enabled only in the Vite
development server; builds, including production and preview, refuse it. Do not expose the dev
server publicly or through a tunnel while its fixed local-dev credentials are usable.

```sh
bun install
bun run dev      # API Worker on http://localhost:3000
bun run desktop  # desktop app, pointed at the local API
bun run check    # format, lint, typecheck and tests
```

Local cloud-CLI testing requires Docker and enabling containers in `apps/api/wrangler.jsonc`. After changing Worker bindings, regenerate types with `bun run --filter @vex/api cf-typegen` and commit the generated file. D1 schema migrations and Wrangler Durable Object class migrations are separate deployment steps; check the target account and R2 provisioning before deploying.

Avatar selection and contextual greetings use the optional `TYPESAFE_API_KEY` Worker secret. Set it locally in `.dev.vars`; for production run `bunx wrangler secret put TYPESAFE_API_KEY` from `apps/api` against the intended account. Never put the key in Wrangler `vars`. Missing platform credentials use an existing TypeSafe BYOK key, otherwise local fallbacks remain available. TypeSafe BYOK configuration is shown only in Advanced Mode.

Contextual greetings are enabled through `GREETING_JEV_ENABLED` in `@vex/core/protocol/hub-socket`, not a UI setting. They send only an accepted home request (up to 2,000 characters, not attachments or chat history) to TypeSafe. The desktop keeps only its category and gentle-tone flag for up to six hours and clears them on sign-out. Automated checks cover policy and privacy behavior, not the model's greeting quality.

See [architecture](docs/architecture.md) for ownership and source entry points, [constraints](docs/constraints.md) for non-obvious boundary rules, and [interface](docs/interface.md) for UI decisions. Desktop testing and packaging notes live in [its README](apps/desktop/README.md).
