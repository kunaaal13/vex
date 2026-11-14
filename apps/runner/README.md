# @kriyabot/runner

Runs a user's Codex and Claude Code turns on their own computer, with its CLI logins and files, for bots set to "Runs on: <this runner>". This is the terminal front end of `@kriyabot/runner`; the desktop app (`apps/desktop`) runs the same runner without a terminal. Design: `docs/architecture.md` §9 Local runner.

```sh
bun run runner pair <token> --url https://<kriyabot-host>   # token from Settings → Runners → Add runner
bun run runner [--root ~/kriyabot-workspace]                 # keep it running
```

Each bot works in `<root>/bot-<id>`, or, in a project chat, in the project's folder (Settings → Projects): the runner checks it is an existing folder inside your home folder, symlinks resolved, and keeps its checkpoints under `<root>/.checkpoints/projects/`, never in your repository. A worktree chat works in `<project>/.kriya/worktrees/<chat>` on its own `kriya/…` branch, made (and the project's setup command run) before its first turn. Pairing is saved in `~/.kriyabot/runner.json`; removing the runner in Settings revokes it.

Files the user attaches to a message are downloaded before the turn to `<root>/bot-<id>/attachments/<seq>/<name>` (from `GET /runner/attachments/<id>`, with the runner's own token), and the prompt lists their paths. In a project they go to `<project>/.kriya/attachments/…`, and `.kriya/` is added to the repository's `.git/info/exclude`.

## Run it as a service

Pair first, then:

```sh
bun run runner install [--root ~/kriyabot-workspace]   # start at login, restart if it exits
bun run runner uninstall                               # stop it and remove the service
```

- **macOS:** writes `~/Library/LaunchAgents/dev.kriya.runner.plist` and loads it with `launchctl bootstrap gui/<uid>`. Output goes to `~/.kriyabot/runner.log`.
- **Linux:** writes `~/.config/systemd/user/kriya-runner.service` and runs `systemctl --user enable --now`. Read its output with `journalctl --user -u kriya-runner.service -f`. To keep it running while you are logged out, run `loginctl enable-linger $USER` once.

The service runs this checkout's `src/main.ts` with the Bun and the `PATH` of the shell that installed it. After moving the checkout or changing Bun, run `install` again.

## Updating

`git pull && bun install` in the Kriya folder, then restart the runner (or `bun run runner install` again for the service). Settings → Runners shows each runner's version; a runner too old for the server is marked "Update needed", and its turns fail with the same hint.

## Connection

- **Reconnects** with jittered exponential backoff (up to 60 s) and pings the server every 20 s. When it hears nothing for 50 s (for example, after the computer slept), it drops the socket and reconnects.
- **Turns survive a dropped connection.** A running turn keeps going; its events are numbered and kept until the server acknowledges them, then replayed after reconnecting. The server waits 3 minutes for the runner to come back before it fails the turn.
- **Stop** ends the CLI's whole process group, so no `codex` or `claude` process is left behind. Quitting the runner (Ctrl-C or the service stopping) does the same for every running turn.

## Checkpoints

Before and after each turn the runner captures the bot's folder into a shadow git repository, `<root>/.checkpoints/bot-<id>.git` (the folder's own `.git` is never touched), so the chat can show what a turn changed and revert it (`docs/architecture.md` §7 Checkpoints and changes).

## Files

| File             | Contents                                                                |
| ---------------- | ----------------------------------------------------------------------- |
| `src/main.ts`    | Commands (`pair`, `install`, `uninstall`, run)                          |
| `src/config.ts`  | The saved pairing (`~/.kriyabot/runner.json`), `--root` and other flags |
| `src/service.ts` | launchd plist and systemd unit for `install` / `uninstall`              |

The runner itself (connection, turns, adapters, replay buffer) is `@kriyabot/runner` in `packages/runner`; see its README.
