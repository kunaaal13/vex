import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { delimiter, dirname, isAbsolute, join } from "node:path"

import { configFile } from "./config"

/** launchd's name for the runner (macOS). */
const LAUNCHD_LABEL = "dev.vex.runner"

/** systemd's name for the runner (Linux). */
const SYSTEMD_UNIT = "vex-runner.service"

/** The names an install made before the rename used. Removed when the new one takes over. */
const LEGACY_LAUNCHD_LABEL = "dev.kriya.runner"
const LEGACY_SYSTEMD_UNIT = "kriya-runner.service"

/** Where the service writes the runner's output. */
const LOG_FILE = join(homedir(), ".vex", "runner.log")

const PLIST_FILE = join(homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`)
const UNIT_FILE = join(homedir(), ".config", "systemd", "user", SYSTEMD_UNIT)

const LEGACY_PLIST_FILE = join(
  homedir(),
  "Library",
  "LaunchAgents",
  `${LEGACY_LAUNCHD_LABEL}.plist`,
)
const LEGACY_UNIT_FILE = join(homedir(), ".config", "systemd", "user", LEGACY_SYSTEMD_UNIT)

/** The command the service runs: this Bun, this runner, the chosen workspace root. */
function runnerCommand(root: string): [string, ...string[]] {
  return [
    process.execPath,
    "--no-env-file",
    process.argv[1] ?? join(import.meta.dir, "main.ts"),
    "--root",
    root,
  ]
}

function xml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

/** One systemd argument, quoted; `%` is systemd's specifier character, so it is doubled. */
function systemdQuote(text: string): string {
  return `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("\n", "\\n").replaceAll("\r", "\\r")}"`
}

/**
 * A launchd agent that starts the runner at login and restarts it if it exits. PATH is the
 * installing shell's, since launchd's own lacks the folders `node` and the CLIs live in.
 */
function launchdPlist(root: string): string {
  const args = runnerCommand(root)
    .map((arg) => `    <string>${xml(arg)}</string>`)
    .join("\n")

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args}
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${xml(Bun.env.PATH ?? "/usr/bin:/bin")}</string>
  </dict>
  <key>WorkingDirectory</key>
  <string>${xml(import.meta.dir)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xml(LOG_FILE)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(LOG_FILE)}</string>
</dict>
</plist>
`
}

/** A systemd user unit that starts the runner with the user's session and restarts it on exit. */
function systemdUnit(root: string): string {
  const [bun, ...args] = runnerCommand(root)
  const command = [`:${bun}`, ...args].map(systemdQuote).join(" ")
  const path = (Bun.env.PATH ?? "/usr/bin:/bin").split(delimiter).filter(isAbsolute).join(delimiter)

  return `[Unit]
Description=Vex runner
After=network-online.target

[Service]
ExecStart=${command}
Environment=${systemdQuote(`PATH=${path}`)}
UMask=0077
NoNewPrivileges=true
KillMode=mixed
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`
}

/** Runs a service-manager command, echoing it; false when it failed. */
function run(command: string[]): boolean {
  console.log(`$ ${command.join(" ")}`)

  const result = Bun.spawnSync(command, { stdout: "inherit", stderr: "inherit" })

  return result.exitCode === 0
}

function launchdDomain(): string {
  return `gui/${process.getuid?.() ?? 0}`
}

/**
 * `bun run runner install`: registers the runner as a login service (launchd on macOS, a systemd
 * user unit on Linux) that keeps it running, then starts it.
 */
export function installService(root: string): void {
  if (configFile() === null) {
    console.error("Pair the runner first: bun run runner pair <token> --url <Vex URL>")
    process.exit(1)
  }

  mkdirSync(dirname(LOG_FILE), { recursive: true })

  if (process.platform === "darwin") {
    mkdirSync(dirname(PLIST_FILE), { recursive: true })
    writeFileSync(PLIST_FILE, launchdPlist(root))
    // An install from before the rename is still loaded and would start a second runner at
    // login: stop it and take its file away, now that the new one is written.
    run(["launchctl", "bootout", `${launchdDomain()}/${LEGACY_LAUNCHD_LABEL}`])
    rmSync(LEGACY_PLIST_FILE, { force: true })
    // A previous install may still be loaded; replacing it needs a bootout first.
    run(["launchctl", "bootout", `${launchdDomain()}/${LAUNCHD_LABEL}`])

    const started = run(["launchctl", "bootstrap", launchdDomain(), PLIST_FILE])

    if (!started) process.exit(1)

    console.log(`Installed. It starts at login and logs to ${LOG_FILE}.`)

    return
  }

  if (process.platform === "linux") {
    mkdirSync(dirname(UNIT_FILE), { recursive: true })
    writeFileSync(UNIT_FILE, systemdUnit(root))

    // The pre-rename unit would keep running beside this one: stop and remove it first.
    run(["systemctl", "--user", "disable", "--now", LEGACY_SYSTEMD_UNIT])
    rmSync(LEGACY_UNIT_FILE, { force: true })

    const loaded = run(["systemctl", "--user", "daemon-reload"])
    const enabled = loaded && run(["systemctl", "--user", "enable", SYSTEMD_UNIT])
    const started = enabled && run(["systemctl", "--user", "restart", SYSTEMD_UNIT])

    if (!started) process.exit(1)

    console.log(`Installed. See its log with: journalctl --user -u ${SYSTEMD_UNIT} -f`)

    return
  }

  console.error(`No service support on ${process.platform}; run it with: bun run runner`)
  process.exit(1)
}

/** `bun run runner uninstall`: stops the login service and removes its file. */
export function uninstallService(): void {
  if (process.platform === "darwin") {
    run(["launchctl", "bootout", `${launchdDomain()}/${LAUNCHD_LABEL}`])
    rmSync(PLIST_FILE, { force: true })
    // An install made before the rename is removed too, so nothing starts at login.
    run(["launchctl", "bootout", `${launchdDomain()}/${LEGACY_LAUNCHD_LABEL}`])
    rmSync(LEGACY_PLIST_FILE, { force: true })
    console.log("Uninstalled. The runner no longer starts at login.")

    return
  }

  if (process.platform === "linux") {
    run(["systemctl", "--user", "disable", "--now", SYSTEMD_UNIT])
    rmSync(UNIT_FILE, { force: true })
    run(["systemctl", "--user", "disable", "--now", LEGACY_SYSTEMD_UNIT])
    rmSync(LEGACY_UNIT_FILE, { force: true })
    run(["systemctl", "--user", "daemon-reload"])
    console.log("Uninstalled. The runner no longer starts at login.")

    return
  }

  console.error(`No service support on ${process.platform}.`)
  process.exit(1)
}
