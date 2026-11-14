# Kriya

A personal, multi-user team of AI bots, deployed on Cloudflare. Bots run on API models (Workers AI, your own keys) or on your own Codex (ChatGPT plan) or Claude Code (Claude plan) subscription through the unmodified vendor CLI. MCP is first-class.

![Home](docs/screenshots/home.png)

## Screenshots

### Make a bot

Give it a face, a name and a role, or have Karta build it for you.

![New bot](docs/screenshots/new-bot.png)

![Edit face](docs/screenshots/bot-face.png)

### Chat with a bot on a project

Bots run Codex or Claude Code against your project and show what they changed.

![Chat](docs/screenshots/chat.png)

### Connectors

Connect your apps once, then turn each on for the bots that should use it.

![Connectors](docs/screenshots/connectors.png)

### Appearance

Theme colors, presets and app icons.

![Appearance](docs/screenshots/appearance.png)

## Development

```sh
bun install
bun run dev      # API Worker on http://localhost:3000
bun run desktop  # desktop app, pointed at the local API
bun run check    # format, lint, typecheck and tests
```

See [`docs/architecture.md`](docs/architecture.md) for how it fits together.
