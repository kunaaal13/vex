import { isAbsolute } from "node:path"

import { isArray, isString } from "@vex/core/utils/guards"

/**
 * The login service files the runner installs (a launchd agent on macOS, a systemd user unit on
 * Linux), as text, and the workspace root read back out of them. Pure: `service.ts` writes,
 * loads and removes them.
 */

/** launchd's name for the runner (macOS). */
export const LAUNCHD_LABEL = "dev.vex.runner"

/** systemd's name for the runner (Linux). */
export const SYSTEMD_UNIT = "vex-runner.service"

/** A revoked pairing needs human action before the service can run again. */
export const RUNNER_REMOVED_EXIT_STATUS = 77

/** What a service file runs and with which environment. */
export interface ServiceSpec {
  /** The runner's command line, program first. */
  command: readonly [string, ...string[]]
  /** The installing shell's PATH. */
  path: string | undefined
  /** The Bun that installed the service, for the runner's own children. */
  bun: string
}

/** What a launchd agent needs beyond {@link ServiceSpec}. */
export interface LaunchdSpec extends ServiceSpec {
  /** The folder the runner starts in. */
  workingDirectory: string
  /** Where launchd writes the runner's output. */
  logFile: string
}

/** `path` with only absolute entries: a relative one would resolve against the runner's folder. */
export function servicePath(path: string | undefined, separator: string): string {
  return (path ?? ["/usr/bin", "/bin"].join(separator))
    .split(separator)
    .filter((entry) => isAbsolute(entry))
    .join(separator)
}

/** `text` escaped for an XML text node or attribute. */
export function xml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
}

/** One systemd argument, quoted; `%` is systemd's specifier character, so it is doubled. */
export function systemdQuote(text: string): string {
  return `"${text.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("%", "%%").replaceAll("\n", "\\n").replaceAll("\r", "\\r")}"`
}

/** Undoes {@link systemdQuote} on the inside of one quoted argument. */
export function systemdUnquote(quoted: string): string {
  return quoted.replaceAll("%%", "%").replace(/\\([nr"\\])/g, (_, char: string) => {
    if (char === "n") return "\n"

    if (char === "r") return "\r"

    return char
  })
}

/**
 * A launchd agent that starts the runner at login and restarts it after a failure. PATH is the
 * installing shell's absolute entries, since launchd's own lacks the folders `node` and the CLIs
 * live in.
 */
export function launchdPlist(spec: LaunchdSpec): string {
  const args = [...spec.command, "--launchd"]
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
    <string>${xml(servicePath(spec.path, ":"))}</string>
    <key>VEX_RUNNER_BUN</key>
    <string>${xml(spec.bun)}</string>
  </dict>
  <key>WorkingDirectory</key>
  <string>${xml(spec.workingDirectory)}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>ThrottleInterval</key>
  <integer>10</integer>
  <key>StandardOutPath</key>
  <string>${xml(spec.logFile)}</string>
  <key>StandardErrorPath</key>
  <string>${xml(spec.logFile)}</string>
</dict>
</plist>
`
}

/** A systemd user unit that starts the runner with the user's session and restarts it on exit. */
export function systemdUnit(spec: ServiceSpec): string {
  const [program, ...args] = spec.command
  const command = [`:${program}`, ...args].map(systemdQuote).join(" ")

  return `[Unit]
Description=Vex runner
After=network-online.target

[Service]
Type=exec
ExecStart=${command}
Environment=${systemdQuote(`PATH=${servicePath(spec.path, ":")}`)}
Environment=VEX_RUNNER_SYSTEMD=1
Environment=${systemdQuote(`VEX_RUNNER_BUN=${spec.bun}`)}
UMask=0077
NoNewPrivileges=true
KillMode=mixed
Restart=always
RestartSec=5
RestartPreventExitStatus=${RUNNER_REMOVED_EXIT_STATUS}

[Install]
WantedBy=default.target
`
}

/** The `--root` a systemd unit runs the runner with, or null when the unit names none. */
export function systemdUnitRoot(unit: string): string | null {
  const root = /^ExecStart=.+ "--root" "((?:[^"\\]|\\.)*)"$/m.exec(unit)?.[1]

  return root ? systemdUnquote(root) : null
}

/** The `--root` in a launchd agent's `ProgramArguments` (as `plutil` prints them), or null. */
export function launchdArgsRoot(args: unknown): string | null {
  if (!isArray(args)) return null

  const index = args.indexOf("--root")
  const root = index >= 0 ? args[index + 1] : null

  return isString(root) ? root : null
}
