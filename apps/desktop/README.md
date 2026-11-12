# @kriyabot/desktop

Kriyabot for macOS and Linux: Kriya's UI in a sandboxed window, served by the app itself, with this computer's runner (`@kriyabot/runner`) built into the main process. Bots set to "Runs on: <this computer>" take their Codex and Claude Code turns here, with the computer's own CLI logins. Design: `docs/architecture.md` §9 Desktop app.

```sh
bun run dev                        # the API (apps/api), at http://localhost:3000
bun run desktop                    # this app against it, with hot reload (KRIYABOT_URL=… for another API)
KRIYABOT_URL=https://… bun run --filter @kriyabot/desktop package          # release/ (dmg, zip / AppImage)
bun run --filter @kriyabot/desktop package -- --dir                        # unpacked app only
```

Pair from the app: Settings → Runners → **Use this computer**. Pairing turns on opening at login; the tray (menu bar) shows the runner and turns it off again.

| Path                                                                       | Contents                                                                                                                                                                 |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/main/main.ts`                                                         | Entry: single instance, quit flow (stops the runner and its CLIs; asks first while turns run), links, tray, menu, updater                                                |
| `src/main/app-protocol.ts`                                                 | `app://kriyabot`: the built page (or Vite in development) and the `/api` proxy that signs requests with the session                                                      |
| `src/main/session-token.ts`                                                | The session's bearer token, encrypted with `safeStorage`; the page never sees it                                                                                         |
| `src/main/window.ts`                                                       | The main window: sandbox, hidden-inset title bar on macOS, links off the app go to the browser, permission filter                                                        |
| `src/main/ipc.ts`                                                          | `@kriyabot/protocol/desktop` calls, only from the main window's top frame on `app://kriyabot`                                                                            |
| `src/main/notifications.ts`                                                | Native notifications for the page, replaced by tag; a click opens the notice's page                                                                                      |
| `src/main/runner-host.ts`                                                  | Pairing, starting and stopping the runner, status, keeping the computer awake while a turn runs                                                                          |
| `src/main/pairing-store.ts`                                                | The runner's pairing, as a `safeStorage` secret (`secure-file.ts`; refused on Linux without a keyring)                                                                   |
| `src/main/shell-env.ts`                                                    | Copies PATH and friends from the login shell, so CLIs find `git`, `bun`, Homebrew tools                                                                                  |
| `src/main/urls.ts`, `csp.ts`, `shell-env-output.ts`, `unreachable-page.ts` | Pure helpers                                                                                                                                                             |
| `src/preload/preload.ts`                                                   | `window.kriyabotDesktop` and `<html data-desktop="<platform>">` (the page's CSS makes room for the traffic lights)                                                       |
| `src/renderer/`                                                            | The UI (Feature-Sliced Design; Vite, TanStack Router, Query, Form, Tailwind, shadcn); `index.html`, `main.tsx`, `routes/`                                                |
| `scripts/`                                                                 | `build.ts` (Bun bundles main as ESM and preload as CJS; Vite builds the page), `dev.ts` (Vite plus a renamed dev Electron.app on macOS), `package.ts` (electron-builder) |

- The app talks to `--url`, `KRIYABOT_URL`, or the URL baked in by `build.ts`, in that order. The page always runs at `app://kriyabot`; only its sockets reach Kriya's host directly.
- Logs: `~/Library/Logs/Kriyabot/main.log` (macOS), with the runner's and the adapters' output.
- Packaged, the adapters and their CLI binaries live in `Resources/runtime/node_modules`, outside the asar. The `runAsNode` fuse stays on for them (a boot line drops `ELECTRON_RUN_AS_NODE` before the adapter loads, and Codex runs its native binary via `CODEX_PATH`); the other risky fuses are off. Without a Developer ID the app is signed ad hoc.
- Releases: push a tag `desktop-v<version>`; `.github/workflows/desktop-release.yml` builds macOS (arm64, x64) and Linux and uploads them to a draft GitHub release. Secrets: `KRIYABOT_URL`, and for a signed, notarized Mac build `MAC_CERTIFICATE_P12_BASE64`, `MAC_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD`, `APPLE_TEAM_ID`.
- Auto-update reads GitHub Releases of `kunaaal13/kriyabot`. A private repo needs a token in the app, so releases must be public, or the feed moved.
- Renderer tests run with Happy DOM preloaded (`bunfig.toml`).
