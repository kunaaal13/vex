# @vex/desktop

The Vex app for macOS and Linux: Vex's UI in a sandboxed window, served by the app itself, with this computer's runner (`@vex/runner`) built into the main process. Bots set to "Runs on: <this computer>" take their Codex and Claude Code turns here, with the computer's own CLI logins. Architecture: [Runtime and ownership](../../docs/architecture.md#runtime-and-ownership).

```sh
bun run dev                        # the API (apps/api), at http://localhost:3000
bun run desktop                    # this app against it, with hot reload (VEX_URL=… for another API)
VEX_URL=https://… bun run --filter @vex/desktop package               # release/ (dmg, zip / AppImage)
bun run --filter @vex/desktop package -- --dir                        # unpacked app only
bun run shots                                                         # every screen before and after, light and dark, offscreen
```

## Screenshots without a window

`bun run shots` renders the app's real page through its own preload and `app://vex` handler in a hidden offscreen window at 1280x900, and photographs every screen in `src/shots/routes.ts` in light and dark, twice: once at the before revision and once at the after one.

```sh
bun run shots                                  # HEAD against the working tree
bun run shots --before main                    # any commit, branch or tag
bun run shots --before main --after feat/foo
```

Each revision is built in a temporary worktree under `.shots/` and removed at the end. The output goes to `apps/desktop/screenshots/<before>-to-<after>/` (gitignored): `<screen>-<appearance>-<side>.png` for each capture, `sheet-<screen>.png` pairing before over after and light beside dark, `before.json` and `after.json` with what each capture measured, and `report.json` with the difference list between the revisions. Nothing appears on screen or in the Dock, no port is used, and the page reads a fixture API (`src/shots/fixture-api.ts`) that answers with one signed-in owner and empty lists, so no account or database is involved.

It exits 1 when a screen fails to load, lands on another route, renders its error page, logs a console error or comes back blank. What a review can check without opening the images is in the JSON: the appearance the pixels show against the one the page asked for, horizontal overflow, elements whose content is clipped, and the content column's box and width cap. Each side captures every screen three times, because animated screens never photograph the same way twice: the largest of the two self-differences is that screen's noise floor, and a before and after pixel difference is only reported when it clears that floor by a quarter.

A route added to `src/shots/routes.ts` is captured and gets its own sheet. A route that reads data needs an answer in `fixture-api.ts` first. Each revision's own build script runs, so use refs you trust. Delete the output folder when you are done with it.

Pair from the app: Settings → Computers → **Add computer**. Pairing turns on opening at login (a checkbox in the app menu). There is no tray icon: on macOS, closing the window hides it while the runner keeps going.

| Path                                                                                                                                       | Contents                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/main/main.ts`                                                                                                                         | Entry: single instance, quit flow (asks in the page's own dialog, then stops the runner and its CLIs, giving up after 900 ms so the quit never hangs), links, menu, Dock icon, updater   |
| `src/main/app-menu.ts`                                                                                                                     | The app menu, with Open at Login                                                                                                                                                         |
| `src/main/quit-confirmation.ts`, `src/main/quit-dialog.ts`, `src/main/quit-prompt.ts`                                                      | Whether quitting asks first ("Don't ask again" or Settings, saved in `quit-prefs.json`), and the question itself, drawn by the page in `renderer/app/layout/quit-confirmation.tsx`       |
| `src/main/app-name.ts`, `src/main/app-identity.ts`                                                                                         | `APP_DISPLAY_NAME` and the internal `app.getName()`: Vex ("Vex Dev" in development), which names the keychain entry and the log folder                                                   |
| `src/main/app-icon.ts`                                                                                                                     | The system-aware orb icon and its Dock or taskbar animation (`build/app-icons/vex-{light,dark}.png`)                                                                                     |
| `src/main/app-log.ts`                                                                                                                      | The app's log file, rotated past a size limit                                                                                                                                            |
| `src/main/window/app-protocol.ts`                                                                                                          | `app://vex`: the built page (or Vite in development) and the `/api` proxy that signs requests with the session                                                                           |
| `src/main/credentials/session-token.ts`                                                                                                    | The session's bearer token; the page never sees it                                                                                                                                       |
| `src/main/window/window.ts`                                                                                                                | The main window: sandbox, no spellcheck, hidden-inset title bar on macOS, links off the app go to the browser, permission filter, right-click menu, crash watch                          |
| `src/main/window/window-state.ts`                                                                                                          | The window's last size and position (`window-state.json`)                                                                                                                                |
| `src/main/ipc.ts`                                                                                                                          | `@vex/core/protocol/desktop` calls, only from the main window's top frame on `app://vex`; `pickFolder` opens the native folder dialog for adding a project                               |
| `src/main/window/context-menu.ts`                                                                                                          | The native right-click menu (Copy Link, Cut/Copy/Paste/Select All) when the page shows none of its own                                                                                   |
| `src/main/window/renderer-watch.ts`                                                                                                        | Reloads a crashed page (with backoff, then asks Reload / Quit) and offers Wait / Reload for a hung one                                                                                   |
| `src/main/window/window-glass.ts`                                                                                                          | Frosts the window on macOS: loads `window-blur.node` (`native/window-blur.m`, compiled by `scripts/build.ts`) and sets the blur behind the window, falling back to vibrancy              |
| `src/main/window/webrtc.ts`                                                                                                                | `limitWebRtc`: no direct-UDP WebRTC in any window (defence in depth for bot views)                                                                                                       |
| `src/main/updater.ts`                                                                                                                      | electron-updater: downloads in the background, tells the page, restarts into the update through the quit flow (else installs on quit)                                                    |
| `src/main/notifications.ts`                                                                                                                | Native notifications for the page, replaced by tag; a click opens the notice's page                                                                                                      |
| `src/main/local-execution/plan-usage-local.ts`                                                                                             | `LocalPlanUsage`: this computer's Codex and Claude plan usage, read from their own logins                                                                                                |
| `src/main/local-execution/runner-host.ts`                                                                                                  | Pairing, starting and stopping the runner, status, keeping the computer awake while a turn runs                                                                                          |
| `src/main/window/preview.ts`                                                                                                               | `previewView(html, appearance)`: checks a bot's view in a hidden offscreen window, framed as in the chat, for `html_preview`                                                             |
| `src/main/credentials/secret-store.ts`, `src/main/credentials/secure-file.ts`                                                              | Where secrets live: `safeStorage` keychain when packaged (refused on Linux without a keyring), a marked local file in development, and a read that touches nothing when no secret exists |
| `src/main/credentials/pairing-store.ts`                                                                                                    | The runner's pairing, kept in that store                                                                                                                                                 |
| `src/main/local-execution/shell-env.ts`                                                                                                    | Copies PATH and friends from the login shell, so CLIs find `git`, `bun`, Homebrew tools                                                                                                  |
| `src/main/window/urls.ts`, `src/main/window/csp.ts`, `src/main/local-execution/shell-env-output.ts`, `src/main/window/unreachable-page.ts` | Pure helpers                                                                                                                                                                             |
| `src/main/window/context-menu-items.ts`, `src/main/window/renderer-recovery.ts`, `src/main/update-notes.ts`                                | Pure helpers: right-click menu entries, crash reload policy, release notes as plain text                                                                                                 |
| `scripts/shots.ts`, `src/shots/*`                                                                                                          | `bun run shots`: the offscreen before and after capture, its route list, fixture API and measurements                                                                                    |
| `scripts/perf/*`                                                                                                                           | `bun run perf`: the [renderer benchmark](#renderer-benchmark), its scenarios and the checked-in `baseline.json`                                                                          |
| `src/preload/preload.ts`                                                                                                                   | `window.kriyabotDesktop` and `<html data-desktop="<platform>">` (the page's CSS makes room for the traffic lights)                                                                       |
| `src/renderer/`                                                                                                                            | The UI (Feature-Sliced Design; Vite, TanStack Router, Query, Form, Tailwind, shadcn); `index.html`, `main.tsx`, `routes/`                                                                |
| `scripts/`                                                                                                                                 | `build.ts` (Bun bundles main as ESM and preload as CJS; Vite builds the page), `dev.ts` (Vite plus a renamed dev Electron.app on macOS), `package.ts` (electron-builder)                 |

- The app talks to `--url`, `VEX_URL` (or the older `KRIYABOT_URL`), or the URL baked in by `build.ts`, in that order. The page always runs at `app://vex`; only its sockets reach Vex's host directly.
- Logs: `~/Library/Logs/Vex/main.log` on macOS (`Vex Dev` in development), `~/.config/Vex/logs` on Linux, with the runner's and the adapters' output. The folder follows `app.getName()` (see `app-identity.ts`).
- Adapter packaging uses `runtime/package.json` and `runtime/bun.lock`, a standalone project outside the workspace globs. Packaging requires its exact adapter pins to match this app's manifest and the lockfile, copies the root `bunfig.toml` supply-chain policy into temporary staging, and installs with `--frozen-lockfile --linker hoisted --ignore-scripts`. To update adapters, change both manifests, copy the runtime manifest and root `bunfig.toml` into a fresh directory outside this repository, run `bun install --lockfile-only --save-text-lockfile --linker hoisted --ignore-scripts` there, and copy its `bun.lock` back to `runtime/bun.lock` for review. Do not run installation inside `runtime/`: Bun may discover the enclosing workspace. From the repository root, run `VEX_TEST_RUNTIME_INSTALL=1 bun test apps/desktop/scripts/runtime.test.ts` to verify a real isolated install; without the variable, the network-capable install smoke test is skipped. This does not replace packaged-artifact testing on each target OS/CPU.
- Packaged, the adapters and their CLI binaries live in `Resources/runtime/node_modules`, outside the asar. The `runAsNode` fuse stays on for them (a boot line drops `ELECTRON_RUN_AS_NODE` before the adapter loads, and Codex runs its native binary via `CODEX_PATH`); the other risky fuses are off. Without a Developer ID the app is signed ad hoc.
- Releases: built locally for now with `bun run package` here (`scripts/package.ts`), on a machine of each target OS and CPU; there is no release workflow. For a signed, notarized Mac build set electron-builder's `CSC_LINK` (or `CSC_NAME`), `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`; `VEX_PUBLISH=1` (with `GH_TOKEN`) uploads to a draft GitHub release.
- Upgrade from Kriya: install Vex separately; the new bundle id prevents the old app from updating into it. Turn off Open at Login in Kriya, then quit it before opening Vex so it can move the old data folder. Enable Open at Login in Vex if needed; the old app's setting does not transfer. If both data folders already exist, Vex keeps its own and leaves Kriya's untouched. To recover the old profile instead, quit both apps, move the Vex data folder to a backup location, and open Vex again. On macOS the folders are `~/Library/Application Support/Vex` and `~/Library/Application Support/Kriyabot`; on Linux they are `~/.config/Vex` and `~/.config/Kriyabot`. Do this only if the old profile is the one you want; the two profiles are not merged.
- Publishing and auto-update target GitHub Releases of `kunaaal13/vex`. This repository is private: before distributing auto-updating builds, make the release repository public or configure a separate public feed. `GH_TOKEN` authorizes publishing only; never bundle it into the app. Changing the feed does not change the internal `Vex` identity, bundle id or profile migration.

## Renderer benchmark

`bun run perf` (from this folder) builds the web page and drives it in headless Chrome against the fixture API: a 400-turn chat (open, scroll back, jump, streaming, find, prepend, idle, typing), and a 1,200-turn session that streams 180 more deltas (main-thread work and DOM mutations per delta, delta-to-paint time, retained JS heap). `--coding` adds a tool-heavy chat and a 1,500-line edit's diff (chat open, expand, scroll); `--expect-windowing` asserts the transcript windowing; `--profile` prints CPU hotspots. One run prints a JSON line per scenario.

```sh
bun run perf --coding --profile   # one run, with hotspots
bun run perf --runs 5 --warmup 1  # median, p95, min and max per metric
bun run perf:check                # exit 1 on a regression against scripts/perf/baseline.json
bun run perf:update               # rewrite the baseline after an intended change
```

`perf:check` and `perf:update` run the full suite (`--coding --expect-windowing`) once to warm up and five times measured; a run that throws is retried once. A metric fails when its median passes `max(baseline × (1 + tolerance), baseline + slack)`, and a metric missing from the run fails too; new metrics are listed and pass. `perf:update` sets each tolerance to four times the metric's median absolute deviation over its median (one outlier run moves neither), rounded up to 5%, and never below its kind's floor: `…Ms` 25% + 25 ms, `…HeapBytes` 10% + 512 KiB, `…Bytes` 2% + 4 KiB, counts 10% + 2. Steady metrics (counts, bundle bytes, per-delta costs, heap) gate tightly; long-task totals and open times get the wider budgets their noise needs. Frame-paced metrics (`slowFrames`, frame gaps, delta-to-paint, input-to-frame) are printed but not checked.

- The baseline is only valid on the machine, power state and Chrome that wrote it: it records the machine and Chrome, and `perf:check` warns when the host differs. Regenerate it on the machine that runs the check, plugged in, with other heavy apps closed. On battery, macOS throttles headless Chrome to 30 fps and CPU timings rise by about 40%.
- Set `PERF_CHROME` when no Chrome or Chromium is on `PATH` or in `/Applications`; `bunx @puppeteer/browsers install chrome@stable` fetches Chrome for Testing.
- The browser runs without the back-forward cache: cached earlier pages share the page's isolate and would count several times over in the heap reading.

## Offline release checklist

1. **Identify the candidate.** Use an already-built artifact for the host OS/CPU; record the source revision from the build record, version, architecture and artifact checksum. An old `release/` directory does not establish which checkout was built. From the repository root, inspect an unpacked Mac candidate without opening it:

   ```sh
   app="$PWD/apps/desktop/release/mac-arm64/Vex.app" # adjust for the candidate
   file "$app/Contents/MacOS/Vex"
   /usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist"
   shasum -a 256 "$app/Contents/Resources/app.asar"
   codesign -dv "$app"
   codesign --verify --deep --strict "$app"
   ```

   Require the expected architecture/version and a successful signature check. The asar hash identifies the app payload, **not** the external adapter runtime or the downloadable installer. An ad-hoc signature can pass local verification; it is not Developer ID or notarization evidence.

2. **Exercise both adapter paths.** Run both [sandboxed ACP startup commands](../../packages/runner/README.md#optional-installed-adapter-startup-smoke), pointing the Electron command at the candidate executable and its own `Resources/runtime`. Require exit 0 and a successful `initialize` for **each** of Codex and Claude Code under **each** runtime. Never substitute checkout adapters for missing packaged ones. Then run the [unpaired CLI check](../runner/README.md#offline-release-check-unpaired-cli). Record failures or missing prerequisites as such; the ACP harness requires macOS.

3. **Check the actual window separately.** Use a disposable graphical VM on the matching platform with network disconnected, empty keychain/profile and no vendor logins. Launch the candidate normally (not `ELECTRON_RUN_AS_NODE`); require a visible, responsive signed-out or offline screen, no crash/reload loop, and full process exit on Quit. Discard the VM. If unavailable, mark GUI startup untested: changing `HOME` or `--user-data-dir` alone does not isolate OS protocol registration, keychain or login settings.

4. **Keep release gates separate.** Repeat on each shipped OS/CPU and test the actual distribution files (DMG/ZIP or AppImage). Track Developer ID/Gatekeeper and notarization, update discovery/install, profile migration, deep links, account pairing, vendor login and live turns separately. Neither a handshake nor opening a window verifies those flows. This checklist does not publish, install a runner service or deploy the API.

**Phase 4 local result (2026-11-17):** Existing unpacked macOS arm64 Vex 0.1.0 (`app.asar` SHA-256 `91849d8af7272b189a29201ef7ee8789aaf4858f3febad448398c8dca2ce51ff`); source revision not established. Strict signature verification passed (ad hoc). On macOS 27.2.1 both runtimes reported Node 24.22.2; Codex ACP 2.6.0 and Claude Agent ACP 0.107.0 each negotiated protocol 1 with file-read and network denial verified. The harness initially could not resolve its worker SDK; for this existing install the two commands passed with `NODE_PATH="$(printf '%s' "$PWD"/node_modules/.bun/@agentclientprotocol+sdk@2.4.0+*/node_modules)"` exported from the repository root (one cached match, corresponding to the runner's dev dependency). The unpaired checkout CLI exited 1 with its expected hint, without creating a pairing or workspace. No GUI launch in the host account, installer, other platform, or live release gate was tested.

## Staging sign-off (authorized operator only)

Pending; the offline checks above did not access staging. Use the identified packaged candidate, a disposable profile, a staging-only account and scratch threads.

1. **Sign in and pair.** Point the packaged app at staging, sign in and select **Settings → Computers → Add computer**. Open a test thread, quit fully and relaunch. Require the same session, runner online without re-pairing, and the same thread and history on reopening.
2. **Recover the socket.** With that thread open in the app, interrupt its connection to the staging Worker under the approved procedure. Require the app to reconnect and show a new test message exactly once without signing in again. Record separately whether the Durable Object actually restarted; disconnecting a client alone does not prove that.
3. **Compare execution.** Use separate local-runner and hosted threads with the same approval policy and a harmless Vex tool action configured to ask. Record each column independently:

   | Check        | Local runner                                                                                      | Hosted sandbox                                                         |
   | ------------ | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
   | Approval     | No effect before approval; allow once and verify one effect.                                      | Repeat with the same Vex tool; verify one effect only after approval.  |
   | Cancellation | Start a fresh turn, press Stop while active; verify it ends and produces no further tool effects. | Repeat; verify the hosted turn also ends with no further tool effects. |

4. **Decide GO or HOLD.** [Hosted Codex native tools can bypass approval cards](../../docs/cross-cuttings.md#engines-and-sandbox-check-on-the-next-deploy); a hosted Vex tool pass does not cover native commands. Record candidate, staging revision, test thread IDs, results and decision owner. Hold for failed or unrun checks, or if native approval enforcement is required. Otherwise sign off only with explicit release-owner acceptance of that limitation.

## Verification and build gotchas

- Run React behavior tests from `apps/desktop` so its `bunfig.toml` installs the DOM preload; running the same files from the repository root is not equivalent. Main-process URL, CSP, environment and recovery helpers have unit tests, but sign-in, vendor CLI login, deep links, origin migration and frame CSP need the live desktop/browser/CLI flow.
- Route changes regenerate committed `src/renderer/routeTree.gen.ts` through the TanStack Router Vite plugin: start the desktop or build it, then include the generated diff.
- A renderer build does not exercise packaged adapter paths or native addons; test packaged artifacts on matching OS/CPU machines. API deployment, desktop packaging and release publishing are separate actions.
