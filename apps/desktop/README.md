# @kriyabot/desktop

Kriyabot for macOS and Linux: the web app in a sandboxed window, with this computer's runner (`@kriyabot/runner`) built into the main process. Bots set to "Runs on: <this computer>" take their Codex and Claude Code turns here, with the computer's own CLI logins. Design: `docs/architecture.md` §9 Desktop app.

```sh
bun run dev                        # the web app, at http://localhost:3000
bun run desktop                    # this app against it (KRIYABOT_URL=… for another Kriya)
KRIYABOT_URL=https://… bun run --filter @kriyabot/desktop package          # release/ (dmg, zip / AppImage)
bun run --filter @kriyabot/desktop package -- --dir                        # unpacked app only
```

Pair from the app: Settings → Runners → **Use this computer**. Pairing turns on opening at login; the tray (menu bar) shows the runner and turns it off again.

| Path                                                             | Contents                                                                                                                         |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `src/main/main.ts`                                               | Entry: single instance, quit flow (stops the runner and its CLIs; asks first while turns run), tray, menu, updater               |
| `src/main/window.ts`                                             | The main window: sandbox, hidden-inset title bar on macOS, links off Kriya's origin go to the browser, permission filter         |
| `src/main/ipc.ts`                                                | `@kriyabot/protocol/desktop` calls, only from the main window's top frame on Kriya's origin                                      |
| `src/main/runner-host.ts`                                        | Pairing, starting and stopping the runner, status, keeping the computer awake while a turn runs                                  |
| `src/main/pairing-store.ts`                                      | The pairing, encrypted with `safeStorage` (refused on Linux without a keyring)                                                   |
| `src/main/shell-env.ts`                                          | Copies PATH and friends from the login shell, so CLIs find `git`, `bun`, Homebrew tools                                          |
| `src/main/urls.ts`, `shell-env-output.ts`, `unreachable-page.ts` | Pure helpers                                                                                                                     |
| `src/preload/preload.ts`                                         | `window.kriyabotDesktop` and `<html data-desktop="<platform>">` (the web app's CSS makes room for the traffic lights)            |
| `scripts/`                                                       | `build.ts` (Bun bundles: ESM main, CJS preload), `dev.ts` (a renamed dev Electron.app on macOS), `package.ts` (electron-builder) |

- The app opens `--url`, `KRIYABOT_URL`, or the URL baked in by `build.ts`, in that order.
- Logs: `~/Library/Logs/Kriyabot/main.log` (macOS), with the runner's and the adapters' output.
- Packaged, the adapters and their CLI binaries live in `Resources/runtime/node_modules`, outside the asar. The `runAsNode` fuse stays on for them; the other risky fuses are off.
- Auto-update reads GitHub Releases of `kunaaal13/kriyabot`. A private repo needs a token in the app, so releases must be public, or the feed moved.
