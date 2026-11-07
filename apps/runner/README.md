# @kriyabot/runner

Runs a user's Codex and Claude Code turns on their own computer, with its CLI logins and files, for bots set to "Runs on: <this runner>". Design: `docs/architecture.md` §9 Local runner.

```sh
bun run runner pair <token> --url https://<kriyabot-host>   # token from Settings → Runners → Add runner
bun run runner [--root ~/kriyabot-workspace]                 # keep it running
```

Each bot works in `<root>/bot-<id>`. Pairing is saved in `~/.kriyabot/runner.json`; removing the runner in Settings revokes it.

Files the user attaches to a message are downloaded before the turn to `<root>/bot-<id>/attachments/<seq>/<name>` (from `GET /runner/attachments/<id>`, with the runner's own token), and the prompt lists their paths.
