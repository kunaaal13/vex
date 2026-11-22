# @vex/runner

Runs a user's Codex and Claude Code turns on their own computer, with its CLI logins and files, for bots set to "Runs on: <this runner>". This is the terminal front end of `@vex/runner`; the desktop app (`apps/desktop`) runs the same runner without a terminal. Design: [Local execution constraints](../../docs/constraints.md#desktop-and-local-execution).

```sh
bun run runner pair --device --url https://app.tryvex.cc
bun run runner [--root ~/vex-workspace]                      # keep it running
```

Each bot works in `<root>/bot-<id>`, or, in a project chat, in the project's folder (Settings → Projects): the runner checks it is an existing folder inside your home folder, symlinks resolved, and keeps its checkpoints under `<root>/.checkpoints/projects/`, never in your repository. A worktree chat works in `<project>/.vex/worktrees/<chat>` on its own `vex/…` branch (a chat bound before the rename keeps its `.kriya/worktrees` folder and its stored `kriya/` prefix), made (and the project's setup command run) before its first turn. Pairing is saved in `~/.vex/runner.json` (`~/.kriyabot/runner.json` is still read when that is the only one); removing the runner in Settings revokes it.

Files the user attaches to a message are downloaded before the turn to `<root>/bot-<id>/attachments/<seq>/<name>` (from `GET /runner/attachments/<id>`, with the runner's own token), and the prompt lists their paths. In a project they go to `<project>/.kriya/attachments/…` for compatibility with older runners, and `.vex/` and `.kriya/` are added to the repository's `.git/info/exclude`.

## Offline release check: unpaired CLI

From the repository root with workspace dependencies installed, run this in `sh`. A fresh home hides both current and legacy pairings. The expected exit is **1**, before the runner can open a socket; a module-load error is not a pass.

```sh
(
  set -eu
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  rc=0
  env -i PATH="$PATH" HOME="$tmp" "$(command -v bun)" apps/runner/src/main.ts \
    --root "$tmp/work" >"$tmp/output" 2>&1 || rc=$?
  test "$rc" = 1
  grep -Fx 'Not paired yet. In Vex: Settings → Computers → Add computer.' "$tmp/output"
  test ! -e "$tmp/.vex"
  test ! -e "$tmp/work"
)
```

This checks the **checkout CLI**, not a standalone runner archive, service install, paired connection or turn. For the packaged Electron runtime and the separate Node adapter checks, use the [desktop release checklist](../desktop/README.md#offline-release-checklist).

## Run it as a service

Pair first, then:

```sh
bun run runner install [--root ~/vex-workspace]        # start at login, restart if it exits
bun run runner uninstall                               # stop it and remove the service
```

- **macOS:** writes `~/Library/LaunchAgents/dev.vex.runner.plist` and loads it with `launchctl bootstrap gui/<uid>`. Output goes to `~/.vex/runner.log`, kept at mode 0600 and moved to `runner.old.log` at startup once it passes 5 MB.
- **Linux:** writes `~/.config/systemd/user/vex-runner.service` and enables and restarts the systemd user service. Read its output with `journalctl --user -u vex-runner.service -f`. To keep it running while you are logged out, run `loginctl enable-linger $USER` once.

The service runs this checkout's `src/main.ts` with the Bun and the absolute `PATH` entries of the shell that installed it. After moving the checkout or changing Bun, run `install` again.

## Install and pair a computer

Use a non-root account with Bash, Bun, Node.js 22 or later, and Git. The installer supports macOS and Linux on x86-64 and ARM64, including Linux under WSL 2. Use the account that has your Codex or Claude Code sign-in.

```sh
curl -fsSL https://app.tryvex.cc/runner/install.sh | bash
```

Choose **Open browser** or **Headless** in the terminal. The browser opens with the code filled in. In headless mode, open the link on another device and enter the displayed code. Sign in to Vex, check the computer name and code, then select **Pair runner**. The computer appears in **Settings → Computers** when it connects.

The installer checks the archive and installs pinned adapters. It starts a login service on a macOS desktop or in a Linux systemd user session. Without a service manager, it runs in the terminal. To select headless mode without a prompt, pass `bash -s -- --headless`. On Linux, enable lingering if the server stops user services when you sign out.

### Update the runner

On macOS and Linux, the installed `vex` command lives in `~/.local/bin`. The runner checks for updates when it starts and about every six hours. It verifies the signed release and archive, then restarts when no work or delivery is pending. Updates keep the pairing and workspace.

Run `vex update` or `vex upgrade` to check now. To turn automatic checks off, run `vex update --disable-auto`. To turn them back on, run `vex update --enable-auto`. Manual updates work with either setting.

For the first signed install, stop an older runner while it is idle. Obtain the installer and verifier from a vetted checkout or other independently verified source. Install `release-trust.json` in `~/.vex/runner` from the separate release authority. It contains the Ed25519 public key in `publicKey` and a positive release floor in `minimumSequence`. Run the trusted Bash installer with `--require-signed`, or the trusted Windows installer with `-RequireSigned`. Keep the trust file and signed release state in place across reinstalls. Automatic updates require trust enrollment.

The normal copy-and-paste install and managed bootstrap do not provision that independent trust on their own. Before enrollment they use the HTTPS origin and the installer's archive checksum. If a signed release passes verification but service activation fails, the installer can restore the previous local service without lowering the accepted release floor. Retry the same signed release or a newer one rather than deleting the receipt.

A release operator supplies the offline PEM private key on stdin to `bun --no-env-file apps/runner/scripts/sign-release.ts <runner-assets> <sequence> <version>`. Use a sequence higher than the last signed release and use the version stored in the archive’s `release-version` file. The script checks that version and produces `release.json` and `release.sig` for the archive in that directory. Keep the private key with the separate signer.

### Run project CI

Pair a dedicated Linux runner, [prepare a pinned local CI image](../../packages/runner/README.md#isolated-ci-executor), and enable CI for that runner in the project. Start the CI worker explicitly:

```sh
vex ci --image "$VEX_CI_IMAGE"
```

The worker uses the saved pairing to claim one job at a time. It stops the container if the job lease is revoked or cannot be confirmed. Press Ctrl+C to cancel the current job and stop polling. Add `--once` to claim at most one job and exit, including when there is no queued job.

### Uninstall the login service

For a connected runner installed as a macOS login agent or a Linux systemd user service, open its actions in **Settings → Computers** and choose **Uninstall runner service**. Update the runner with the installer if this action is absent. Vex revokes its pairing after the machine confirms cleanup.

On the paired machine, use the installer with `--uninstall` to stop the login service and clear its local pairing. If the runner is in the foreground, stop it with Ctrl+C first.

```sh
curl -fsSL https://app.tryvex.cc/runner/install.sh | bash -s -- --uninstall
```

This keeps the workspace, logs and downloaded runner packages. In **Settings → Computers**, remove the computer to revoke its server-side pairing.

### Windows foreground preview

Use Windows PowerShell 5.1 or later, Bun, Node.js 22 or later, and Git. Run under the account that will use Vex.

```powershell
& ([scriptblock]::Create((Invoke-RestMethod 'https://app.tryvex.cc/runner/install.ps1')))
```

Add `-Headless` to show the sign-in link and code, or `-Repair` to start a new pairing. The installer verifies the archive and saves the pairing in the Windows user profile. Keep the console open while the runner is in use. To update it, stop the runner and run the installer again.

## Vex cloud computers

The Computers settings page can provision one persistent VM per active Whop subscriber. Its bots
can select the same runner in their engine settings. Provisioning requires the Worker secret
`INSTABOX_API_KEY`, with `machines:read`, `machines:write` and `machines:delete` in a dedicated Vex
workspace. `machines:write` covers runner setup over exec. Set `VEX_MANAGED_COMPUTERS_ENABLED=true`
after verifying the customer-facing right to use that workspace and testing the lifecycle with a
separate staging workspace key. The protected release supplies the installer digest and the
independent runner signing key. Setup checks the installer and verifies the signed release before
pairing the computer.

Setup creates a private 2-vCPU, 4-GiB Linux VM on demand. InstaBox assigns 20 GiB at creation for
this size and suspends after five idle minutes. A turn can hold a lease for up to 60 minutes and
releases it after confirmed completion. Retrying setup uses the stored machine or create operation.
Removing the computer deletes its disk and pairing after the provider completes deletion. Back up
needed files before removal.

Vex also removes the computer on its own. Deleting the account removes it at once. When paid access
lapses, the hub removes it 14 days later (`MANAGED_ACCESS_GRACE_MS` in
`runner-hub/managed-reaper.ts`). It checks daily, and an unknown billing answer never counts as a
lapse. Bots that used the computer are unassigned.

Before enabling this for customers, verify the real VM's runner bootstrap, CLI credential setup,
first turn, idle suspension, wake, and removal. The local provider fixture checks setup and removal
through the real Worker.

## Private InstaBox pilot

For unattended bootstrap, download the installer to a file first. Run
`bash ./install.sh https://app.tryvex.cc --pair-stdin` and supply the one-time runner pairing token
on stdin. The installer needs a working login service manager and keeps an existing pairing on retry.

Use a dedicated Linux machine in the customer's own InstaBox workspace. Install and pair the Linux runner above, enable lingering, and verify a normal CLI turn on that computer before testing auto-pause. Keep the machine's ports and remote desktop private.

To opt in, set the `VEX_INSTABOX_PILOT` Worker secret to a JSON object with `userId`, `runnerId`, `machineId`, and `apiKey`. Use the IDs of the customer and their dedicated paired computer. The key needs `machines:read` and `machines:exec` in that workspace. Keep it in the Worker secret store. Select the existing computer for a CLI chat as usual. Update and reconnect the runner after configuring the pilot so it reports support for lease deadlines and adapter cleanup.

For multiple customers, set the secret to an array of up to 20 mappings. Each entry needs a unique user ID and machine ID. An invalid or duplicate entry disables the pilot. The single-object format also works.

The pilot accepts at most 4 vCPUs, 8 GiB of memory, and 20 GiB of persistent disk, with auto-pause within 5 idle minutes and a continuous runtime cap of 15 minutes or less. These limits require customer-approved InstaBox plan settings. Vex wakes the computer for one turn through a 10-minute task lease without renewals. A manually stopped or paused machine has to be started from InstaBox. See [auto-pause and runtime limits](https://instabox.sh/docs/machines/auto-pause) and [InstaBox pricing](https://instabox.sh/docs/pricing).

### The life of one turn

The machine has five states, and every one of them is derived from two facts — the task lease on the
machine and the claim in the user's `RunnerHub` — rather than from anything a process remembers.

| State          | Held by                                            | Leaves it by                                              |
| -------------- | -------------------------------------------------- | --------------------------------------------------------- |
| Paused         | Nothing: no lease, so InstaBox pauses it when idle | A turn claims the machine (`instabox-turn:<runnerId>`)    |
| Waking         | The claim                                          | InstaBox confirms the lease; a failed request releases it |
| Awaiting hello | The claim and the lease                            | A hello newer than the wake starts the turn; 90 s ends it |
| Running        | The claim and the lease                            | `turn.done`, `turn.failed`, the lease deadline, or a stop |
| Unconfirmed    | The claim alone                                    | 60 s after the lease's end, when the next turn takes over |

`RunnerHub` (`apps/api/server/durable-objects/runner-hub.ts`) owns every transition;
`PilotTurns` (`runner-hub/pilot.ts`) is the whole sequence and `PilotReservation`
(`runner-hub/reservation.ts`) is the claim.

- **One turn at a time, and the claim is the lock.** It is written before the machine is woken and
  deleted when the turn ends. A turn whose delivery was never confirmed leaves it in place, because a
  fresh job must not join a job that may still be running; it expires 60 s after the lease it was
  made for, so the next turn takes the machine over without anyone being contacted. A turn the
  runner reports complete releases the claim at once. After a reconnect, an absent turn clears
  the claim early only when both runner versions support adapter cleanup. The runner stores
  active adapters in its own work root and checks them before connecting.
- **A claim from an older Worker waits out a wake and lease.** The first attempt gives its old lease ID
  a bounded expiry. A new turn can take the claim once that time passes.
- **The claim expires; it is never cleared by hand.** A hub that is evicted, redeployed or killed
  mid-turn cannot clean up after itself, so a claim that lived forever would strand the customer's
  machine. The one case that clears it early is removing the runner in Settings, since a runner that
  is gone cannot be running a turn.
- **The lease is the deadline on both sides.** Vex asks InstaBox for 10 minutes and sends that
  expiry with `turn.start`; the hub fails the turn at that instant and the runner kills the CLI's
  process group at the same one. A turn is capped by the lease, not by the machine's own 15-minute
  limit, and the lease is never renewed.
- **The box is released however the turn ends.** A lease release has a five-second timeout.
  If the release fails, the lease expires at its scheduled time.
- **A refused turn keeps its monthly allowance** if it never reached the machine and no fallback
  or approved action ran. BotAgent refunds that turn in the month it charged.
- **A restarted hub loses no truth.** Its memory holds live turns, but the claim and the lease are
  what decide who owns the machine, and both outlive it. A runner that comes back holding a turn the
  hub no longer has is told to drop it.

### When a turn does not run

| What happened                         | What the chat says                                        |
| ------------------------------------- | --------------------------------------------------------- |
| Another turn still holds the machine  | Wait until its lease and grace period end                 |
| The machine did not come back in 90 s | Start it from InstaBox, then send the message again       |
| The runner is too old for the pilot   | Update Vex Runner on that computer                        |
| The lease ran out mid-turn            | The task lease expired; send it again                     |
| The computer was removed or re-paired | Pair it again, and update the secret to the new runner ID |

A machine that someone stopped by hand stays stopped: Vex only wakes a machine InstaBox paused for
idleness. If the computer is paired again, its runner ID changes and the pilot secret has to be
updated to match before the next turn; until then the turn refuses with "Pair this InstaBox computer
before using it." To disable the pilot, remove the Worker secret. The computer then uses the normal
runner connection.

## Updating

`git pull && bun install` in the Vex folder, then restart the runner (or `bun run runner install` again for the service). Settings → Computers shows each computer's version; one too old for the server is marked "Update needed", and its turns fail with the same hint.

## Connection

- **Reconnects** with jittered exponential backoff (up to 60 s) and pings the server every 20 s. When it hears nothing for 50 s (for example, after the computer slept), it drops the socket and reconnects.
- **Turns survive a dropped connection.** A running turn keeps going; its events are numbered and kept until the server acknowledges them, then replayed after reconnecting. The server waits 3 minutes for the runner to come back before it fails the turn.
- **Stop** ends the CLI's whole process group, so no `codex` or `claude` process is left behind. Quitting the runner (Ctrl-C or the service stopping) does the same for every running turn.

## Checkpoints

Before and after each turn the runner captures the bot's folder into a shadow git repository, `<root>/.checkpoints/bot-<id>.git` (the folder's own `.git` is never touched), so the chat can show what a turn changed and revert it ([checkpoint constraints](../../docs/constraints.md#desktop-and-local-execution)).

## Files

| File                  | Contents                                                           |
| --------------------- | ------------------------------------------------------------------ |
| `src/main.ts`         | Commands (`pair`, `install`, `uninstall`, run)                     |
| `src/config.ts`       | The saved pairing (`~/.vex/runner.json`), `--root` and other flags |
| `src/service.ts`      | launchd plist and systemd unit for `install` / `uninstall`         |
| `scripts/bundle.ts`   | The archive and both installers, each pinned to its digest         |
| `scripts/install.sh`  | The macOS and Linux installer                                      |
| `scripts/install.ps1` | The Windows installer, foreground only                             |

The runner itself (connection, turns, adapters, replay buffer) is `@vex/runner` in `packages/runner`; see its README.
