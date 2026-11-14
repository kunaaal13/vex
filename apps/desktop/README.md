# @vex/desktop

The Vex app for macOS and Linux: Vex's UI in a sandboxed window, served by the app itself, with this computer's runner (`@vex/runner`) built into the main process. Bots set to "Runs on: <this computer>" take their Codex and Claude Code turns here, with the computer's own CLI logins. Design: `docs/architecture.md` §9 Desktop app.

```sh
bun run dev                        # the API (apps/api), at http://localhost:3000
bun run desktop                    # this app against it, with hot reload (VEX_URL=… for another API)
VEX_URL=https://… bun run --filter @vex/desktop package               # release/ (dmg, zip / AppImage)
bun run --filter @vex/desktop package -- --dir                        # unpacked app only
```

Pair from the app: Settings → Runners → **Use this computer**. Pairing turns on opening at login (a checkbox in the app menu). There is no tray icon: on macOS, closing the window hides it while the runner keeps going.

| Path                                                                        | Contents                                                                                                                                                                    |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main/main.ts`                                                          | Entry: single instance, quit flow (stops the runner and its CLIs; asks first while turns run), links, menu, Dock icon, updater                                              |
| `src/main/app-menu.ts`                                                      | The app menu, with Open at Login                                                                                                                                            |
| `src/main/quit-prompt.ts`                                                   | Whether quitting asks first ("Don't ask again", saved in `quit-prefs.json`)                                                                                                 |
| `src/main/app-name.ts`                                                      | `APP_DISPLAY_NAME`: Vex ("Vex Dev" in development); `app.getName()` stays Kriyabot                                                                                          |
| `src/main/app-icon.ts`                                                      | The Dock icon the user picked in Settings → Appearance (`app-icon.json`, `build/app-icons/<name>.png`)                                                                      |
| `src/main/app-log.ts`                                                       | The app's log file, rotated past a size limit                                                                                                                               |
| `src/main/app-protocol.ts`                                                  | `app://vex`: the built page (or Vite in development) and the `/api` proxy that signs requests with the session                                                              |
| `src/main/session-token.ts`                                                 | The session's bearer token, encrypted with `safeStorage`; the page never sees it                                                                                            |
| `src/main/window.ts`                                                        | The main window: sandbox, no spellcheck, hidden-inset title bar on macOS, links off the app go to the browser, permission filter, right-click menu, crash watch             |
| `src/main/window-state.ts`                                                  | The window's last size and position (`window-state.json`)                                                                                                                   |
| `src/main/ipc.ts`                                                           | `@vex/protocol/desktop` calls, only from the main window's top frame on `app://vex`; `pickFolder` opens the native folder dialog for adding a project                       |
| `src/main/context-menu.ts`                                                  | The native right-click menu (Copy Link, Cut/Copy/Paste/Select All) when the page shows none of its own                                                                      |
| `src/main/renderer-watch.ts`                                                | Reloads a crashed page (with backoff, then asks Reload / Quit) and offers Wait / Reload for a hung one                                                                      |
| `src/main/window-glass.ts`                                                  | Frosts the window on macOS: loads `window-blur.node` (`native/window-blur.m`, compiled by `scripts/build.ts`) and sets the blur behind the window, falling back to vibrancy |
| `src/main/webrtc.ts`                                                        | `limitWebRtc`: no direct-UDP WebRTC in any window (defence in depth for bot views)                                                                                          |
| `src/main/updater.ts`                                                       | electron-updater: downloads in the background, tells the page, restarts into the update through the quit flow (else installs on quit)                                       |
| `src/main/notifications.ts`                                                 | Native notifications for the page, replaced by tag; a click opens the notice's page                                                                                         |
| `src/main/plan-usage-local.ts`                                              | `LocalPlanUsage`: this computer's Codex and Claude plan usage, read from their own logins                                                                                   |
| `src/main/runner-host.ts`                                                   | Pairing, starting and stopping the runner, status, keeping the computer awake while a turn runs                                                                             |
| `src/main/view-preview.ts`                                                  | `previewView(html, appearance)`: checks a bot's view in a hidden offscreen window, framed as in the chat, for `html_preview`                                                |
| `src/main/pairing-store.ts`, `secure-file.ts`                               | The runner's pairing, as a `safeStorage` secret (refused on Linux without a keyring)                                                                                        |
| `src/main/shell-env.ts`                                                     | Copies PATH and friends from the login shell, so CLIs find `git`, `bun`, Homebrew tools                                                                                     |
| `src/main/urls.ts`, `csp.ts`, `shell-env-output.ts`, `unreachable-page.ts`  | Pure helpers                                                                                                                                                                |
| `src/main/context-menu-items.ts`, `renderer-recovery.ts`, `update-notes.ts` | Pure helpers: right-click menu entries, crash reload policy, release notes as plain text                                                                                    |
| `src/preload/preload.ts`                                                    | `window.kriyabotDesktop` and `<html data-desktop="<platform>">` (the page's CSS makes room for the traffic lights)                                                          |
| `src/renderer/`                                                             | The UI (Feature-Sliced Design; Vite, TanStack Router, Query, Form, Tailwind, shadcn); `index.html`, `main.tsx`, `routes/`                                                   |
| `scripts/`                                                                  | `build.ts` (Bun bundles main as ESM and preload as CJS; Vite builds the page), `dev.ts` (Vite plus a renamed dev Electron.app on macOS), `package.ts` (electron-builder)    |

- The app talks to `--url`, `VEX_URL` (or the older `KRIYABOT_URL`), or the URL baked in by `build.ts`, in that order. The page always runs at `app://vex`; only its sockets reach Vex's host directly.
- Logs: `~/Library/Logs/Kriyabot/main.log` on macOS (`Kriyabot Dev` in development), `~/.config/Kriyabot/logs` on Linux, with the runner's and the adapters' output. The folder follows `app.getName()`, which stays "Kriyabot" on purpose (see `app-name.ts`), so it is not `Logs/Vex`.
- Packaged, the adapters and their CLI binaries live in `Resources/runtime/node_modules`, outside the asar. The `runAsNode` fuse stays on for them (a boot line drops `ELECTRON_RUN_AS_NODE` before the adapter loads, and Codex runs its native binary via `CODEX_PATH`); the other risky fuses are off. Without a Developer ID the app is signed ad hoc.
- Releases: built locally for now with `bun run package` here (`scripts/package.ts`), on a machine of each target OS and CPU; there is no release workflow. For a signed, notarized Mac build set electron-builder's `CSC_LINK` (or `CSC_NAME`), `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`; `KRIYABOT_PUBLISH=1` (with `GH_TOKEN`) uploads to a draft GitHub release.
- Auto-update reads GitHub Releases of `kunaaal13/kriyabot`. A private repo needs a token in the app, so releases must be public, or the feed moved.
- Renderer tests run with Happy DOM preloaded (`bunfig.toml` → `src/renderer/tests/browser.ts`).
