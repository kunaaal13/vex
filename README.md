# Vex

A personal, multi-user team of AI bots, deployed on Cloudflare. Bots run on API models (Workers AI, your own keys) or on your own Codex (ChatGPT plan) or Claude Code (Claude plan) subscription through the unmodified vendor CLI. MCP is first-class.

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

See [`docs/architecture.md`](docs/architecture.md) for how it fits together.
