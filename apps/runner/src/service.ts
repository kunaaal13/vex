import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { once } from "node:events"
import {
  accessSync,
  chmodSync,
  closeSync,
  constants,
  copyFileSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  rmdirSync,
  statSync,
  truncateSync,
  writeFileSync,
} from "node:fs"
import { homedir } from "node:os"
import { dirname, isAbsolute, join } from "node:path"

import { configFile } from "./config"
import {
  LAUNCHD_LABEL,
  launchdArgsRoot,
  launchdPlist,
  RUNNER_REMOVED_EXIT_STATUS,
  SYSTEMD_UNIT,
  systemdUnit,
  systemdUnitRoot,
} from "./service-files"
import { releaseId } from "./update"

export { RUNNER_REMOVED_EXIT_STATUS }

/** The names an install made before the rename used. Removed when the new one takes over. */
const LEGACY_LAUNCHD_LABEL = "dev.kriya.runner"
const LEGACY_SYSTEMD_UNIT = "kriya-runner.service"

/** Where the service writes the runner's output. */
const LOG_FILE = join(homedir(), ".vex", "runner.log")

/** Past this size, the log is moved aside at startup and a fresh one begins. */
const MAX_LOG_BYTES = 5 * 1024 * 1024

const PLIST_FILE = join(homedir(), "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`)
const UNIT_FILE = join(homedir(), ".config", "systemd", "user", SYSTEMD_UNIT)
const INSTALL_DIR = join(homedir(), ".vex", "runner")
const INSTALL_LOCK = join(INSTALL_DIR, "install.lock")
const MAC_INSTALL_LOCK = join(INSTALL_DIR, "install.lock.d")
const UNINSTALL_TIMEOUT_MS = 8_000

const LEGACY_PLIST_FILE = join(
  homedir(),
  "Library",
  "LaunchAgents",
  `${LEGACY_LAUNCHD_LABEL}.plist`,
)
const LEGACY_UNIT_FILE = join(homedir(), ".config", "systemd", "user", LEGACY_SYSTEMD_UNIT)

/** Keeps the workspace argument when replacing a login service. */
export function savedServiceRoot(): string | undefined {
  if (process.platform === "darwin") {
    const file = [PLIST_FILE, LEGACY_PLIST_FILE].find(existsSync)

    if (!file) return undefined

    const plist = Bun.spawnSync([
      "/usr/bin/plutil",
      "-extract",
      "ProgramArguments",
      "json",
      "-o",
      "-",
      file,
    ])
    const args: unknown = plist.exitCode === 0 ? JSON.parse(plist.stdout.toString()) : null
    const root = launchdArgsRoot(args)

    if (root === null)
      throw new Error("Could not read the runner workspace. Install with --root PATH.")

    return root
  }

  if (process.platform !== "linux") return undefined

  const file = [UNIT_FILE, LEGACY_UNIT_FILE].find(existsSync)

  if (!file) return undefined

  const root = systemdUnitRoot(readFileSync(file, "utf8"))

  if (!root) throw new Error("Could not read the runner workspace. Install with --root PATH.")

  return root
}

/**
 * Makes the service's log private and bounded before launchd writes to it: created (or tightened)
 * to mode 0600, since CLI output can carry private text, and moved aside to `runner.old.log`
 * once it passes {@link MAX_LOG_BYTES}. Copy-then-truncate keeps the file launchd already has
 * open in place. Never throws: logging must not stop the runner.
 */
export function prepareServiceLog(file: string = LOG_FILE): void {
  try {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
    closeSync(openSync(file, "a", 0o600))
    chmodSync(file, 0o600)

    if (statSync(file).size <= MAX_LOG_BYTES) return

    const old = join(dirname(file), "runner.old.log")

    copyFileSync(file, old)
    chmodSync(old, 0o600)
    truncateSync(file, 0)
  } catch {
    // A read-only or full disk leaves the log as it is.
  }
}

/** The command the service runs: this Bun, this runner, the chosen workspace root. */
function runnerCommand(root: string): [string, ...string[]] {
  if (releaseId()) return [join(INSTALL_DIR, "current", "vex"), "start", "--root", root]

  return [
    serviceBun(),
    "--no-env-file",
    process.argv[1] ?? join(import.meta.dir, "main.ts"),
    "--root",
    root,
  ]
}

function serviceBun(): string {
  const path = Bun.which("bun")

  if (!path || !isAbsolute(path)) return process.execPath

  // Installers such as Homebrew keep the PATH symlink stable across upgrades.
  // Only use it when it identifies the Bun that is installing the service.
  try {
    if (realpathSync(path) === realpathSync(process.execPath)) return path
  } catch {
    // The PATH entry can disappear during an upgrade.
  }

  return process.execPath
}

function writeServiceFile(file: string, contents: string | Buffer): void {
  const temporary = `${file}.${randomUUID()}.tmp`

  try {
    writeFileSync(temporary, contents, { flag: "wx", mode: 0o600 })
    renameSync(temporary, file)
  } finally {
    rmSync(temporary, { force: true })
  }
}

/** Runs a service-manager command, echoing it; false when it failed. */
function run(command: string[]): boolean {
  console.log(`$ ${command.join(" ")}`)

  const result = Bun.spawnSync(command, { stdout: "inherit", stderr: "inherit" })

  return result.exitCode === 0
}

function runningUnit(unit: string): boolean {
  const result = Bun.spawnSync([
    "systemctl",
    "--user",
    "show",
    "--property=ActiveState",
    "--value",
    unit,
  ])
  const state = result.stdout.toString().trim()

  return state === "active" || state === "activating"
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
    withMacInstallLock(() => installLaunchAgent(root))

    return
  }

  if (process.platform === "linux") {
    // The uninstall-from-Vex handshake takes this lock, so every install path needs the folder,
    // not just the shell installer that already created it.
    mkdirSync(INSTALL_DIR, { recursive: true, mode: 0o700 })
    mkdirSync(root, { recursive: true, mode: 0o700 })
    accessSync(root, constants.W_OK | constants.X_OK)
    mkdirSync(dirname(UNIT_FILE), { recursive: true })
    const previous = existsSync(UNIT_FILE) ? readFileSync(UNIT_FILE) : null
    const legacy = existsSync(LEGACY_UNIT_FILE)
    const wasActive = runningUnit(SYSTEMD_UNIT)
    const legacyActive = legacy && runningUnit(LEGACY_SYSTEMD_UNIT)

    writeServiceFile(
      UNIT_FILE,
      systemdUnit({ command: runnerCommand(root), path: Bun.env.PATH, bun: serviceBun() }),
    )

    const loaded = run(["systemctl", "--user", "daemon-reload"])
    const canRestart =
      loaded && (!legacy || run(["systemctl", "--user", "stop", LEGACY_SYSTEMD_UNIT]))
    const started = canRestart && run(["systemctl", "--user", "restart", SYSTEMD_UNIT])
    const enabled = started && run(["systemctl", "--user", "enable", SYSTEMD_UNIT])

    if (!enabled) {
      if (canRestart) run(["systemctl", "--user", "stop", SYSTEMD_UNIT])

      if (previous) {
        writeServiceFile(UNIT_FILE, previous)
      } else {
        run(["systemctl", "--user", "disable", "--now", SYSTEMD_UNIT])
        rmSync(UNIT_FILE, { force: true })
      }

      run(["systemctl", "--user", "daemon-reload"])

      if (wasActive) run(["systemctl", "--user", "restart", SYSTEMD_UNIT])

      if (legacyActive) run(["systemctl", "--user", "start", LEGACY_SYSTEMD_UNIT])

      process.exit(1)
    }

    if (legacy) {
      run(["systemctl", "--user", "disable", LEGACY_SYSTEMD_UNIT])
      rmSync(LEGACY_UNIT_FILE, { force: true })
    }

    console.log(`Installed. See its log with: journalctl --user -u ${SYSTEMD_UNIT} -f`)

    return
  }

  console.error(`No service support on ${process.platform}; run it with: bun run runner`)
  process.exit(1)
}

function installLaunchAgent(root: string): void {
  mkdirSync(dirname(PLIST_FILE), { recursive: true })
  const services = [
    { job: launchdJob(LAUNCHD_LABEL), file: PLIST_FILE },
    { job: launchdJob(LEGACY_LAUNCHD_LABEL), file: LEGACY_PLIST_FILE },
  ]
  const loaded = services.filter(({ job }) => launchdLoaded(job))
  const previous = existsSync(PLIST_FILE) ? readFileSync(PLIST_FILE) : null
  const stopped: string[] = []
  let replaced = false

  if (loaded.some(({ file }) => !existsSync(file))) {
    throw new Error("A runner is loaded without its login service file. Stop it before installing.")
  }

  try {
    for (const { job, file } of loaded) {
      if (!run(["launchctl", "bootout", job])) {
        throw new Error("Could not stop the previous runner login service.")
      }

      stopped.push(file)
    }

    writeServiceFile(
      PLIST_FILE,
      launchdPlist({
        command: runnerCommand(root),
        path: Bun.env.PATH,
        bun: serviceBun(),
        workingDirectory: releaseId() ? INSTALL_DIR : import.meta.dir,
        logFile: LOG_FILE,
      }),
    )
    replaced = true
    // launchd opens the log as the job starts: it must already be private.
    prepareServiceLog()

    if (!run(["launchctl", "bootstrap", launchdDomain(), PLIST_FILE])) {
      throw new Error("Could not start the runner login service.")
    }
  } catch (cause) {
    if (replaced) {
      if (previous) writeServiceFile(PLIST_FILE, previous)
      else rmSync(PLIST_FILE, { force: true })
    }

    const restored = stopped.map((file) => run(["launchctl", "bootstrap", launchdDomain(), file]))

    if (restored.includes(false)) {
      throw new Error("Could not restart the previous runner login service. Check launchctl.", {
        cause,
      })
    }

    throw cause
  }

  rmSync(LEGACY_PLIST_FILE, { force: true })
  console.log(`Installed. It starts at login and logs to ${LOG_FILE}.`)
}

function withMacInstallLock(action: () => void): void {
  // install.sh holds the lock across pairing. Bun can run behind a wrapper, so use the lock's
  // recorded owner rather than assuming the shell is this command's immediate parent.
  const owner = join(MAC_INSTALL_LOCK, "installer.pid")
  const installer = Bun.env.VEX_RUNNER_INSTALLER_PID

  if (installer && existsSync(owner) && readFileSync(owner, "utf8").trim() === installer) {
    action()

    return
  }

  mkdirSync(INSTALL_DIR, { recursive: true, mode: 0o700 })

  try {
    mkdirSync(MAC_INSTALL_LOCK, { mode: 0o700 })
  } catch {
    throw new Error("Could not lock the runner install folder. Check the machine and try again.")
  }

  try {
    action()
  } finally {
    rmdirSync(MAC_INSTALL_LOCK)
  }
}

/** `bun run runner uninstall`: stops the login service and removes its file. */
export function uninstallService(): void {
  if (process.platform === "darwin") {
    withMacInstallLock(() => {
      uninstallLaunchAgent(LAUNCHD_LABEL, PLIST_FILE)
      uninstallLaunchAgent(LEGACY_LAUNCHD_LABEL, LEGACY_PLIST_FILE)
    })

    return
  }

  if (process.platform === "linux") {
    const configured = existsSync(UNIT_FILE) || existsSync(LEGACY_UNIT_FILE)
    const running = runningUnit(SYSTEMD_UNIT) || runningUnit(LEGACY_SYSTEMD_UNIT)

    if (!configured && !running) return

    const stopped = uninstallLinuxUnit(SYSTEMD_UNIT, UNIT_FILE)
    const legacyStopped = uninstallLinuxUnit(LEGACY_SYSTEMD_UNIT, LEGACY_UNIT_FILE)
    const reloaded = run(["systemctl", "--user", "daemon-reload"])

    if (!stopped || !legacyStopped || !reloaded) {
      throw new Error("Could not remove the runner service. Check systemctl --user and try again.")
    }

    return
  }

  throw new Error(`No service support on ${process.platform}.`)
}

function launchdLoaded(job: string): boolean {
  return Bun.spawnSync(["launchctl", "print", job]).exitCode === 0
}

function uninstallLaunchAgent(label: string, file: string): void {
  const job = launchdJob(label)

  if (launchdLoaded(job) && !run(["launchctl", "bootout", job])) {
    throw new Error(`Could not stop ${label}. Check launchctl and try again.`)
  }

  rmSync(file, { force: true })
}

function uninstallLinuxUnit(unit: string, file: string): boolean {
  if (!existsSync(file)) return !runningUnit(unit) || run(["systemctl", "--user", "stop", unit])

  const disabled = run(["systemctl", "--user", "disable", "--now", unit])

  if (disabled) rmSync(file, { force: true })

  return disabled
}

function launchdJob(label: string): string {
  return `${launchdDomain()}/${label}`
}

function launchdState(label: string) {
  return Bun.spawnSync(["/bin/launchctl", "print", launchdJob(label)], { timeout: 1_000 })
}

function isLaunchdRunner(pid: number): boolean {
  if (pid <= 1) return false

  const status = launchdState(LAUNCHD_LABEL)

  return (
    status.exitCode === 0 && Number(/^\s*pid = (\d+)$/m.exec(status.stdout.toString())?.[1]) === pid
  )
}

/** Only a managed login service can remove itself. A foreground runner has no service to remove. */
export function canUninstallFromVex(): boolean {
  if (process.platform === "darwin") return isLaunchdRunner(process.pid)

  return (
    process.platform === "linux" &&
    Bun.env.VEX_RUNNER_SYSTEMD === "1" &&
    existsSync(INSTALL_DIR) &&
    Bun.which("flock") !== null
  )
}

/** Run the bounded cleanup as a child so the job can report its result before it exits. */
export function requestServiceUninstall(runnerId: string): void {
  const script = process.argv[1]

  if (!script || !canUninstallFromVex())
    throw new Error("This runner service cannot be uninstalled from Vex.")

  const command = [process.execPath, "--no-env-file", script, "uninstall-running-service", runnerId]

  if (process.platform === "darwin") {
    withMacInstallLock(() => runServiceCleanup(command))

    return
  }

  runServiceCleanup(["flock", "--nonblock", "--no-fork", INSTALL_LOCK, ...command])
}

function runServiceCleanup(command: string[]): void {
  const result = Bun.spawnSync(command, { timeout: UNINSTALL_TIMEOUT_MS })

  if (result.exitCode !== 0) {
    throw new Error("Could not uninstall the runner service. Check the machine and try again.")
  }
}

/** Disable the exact caller's login service without killing it before it sends the result. */
export function disableRunningService(): void {
  if (process.platform === "darwin") {
    if (!isLaunchdRunner(process.ppid) || !existsSync(MAC_INSTALL_LOCK))
      throw new Error("This command must be called by the Vex login service.")

    if (existsSync(LEGACY_PLIST_FILE) || launchdState(LEGACY_LAUNCHD_LABEL).exitCode === 0)
      throw new Error("Update the runner service before uninstalling it from Vex.")

    rmSync(PLIST_FILE, { force: true })

    return
  }

  if (!canUninstallFromVex()) throw new Error("This runner service cannot be uninstalled from Vex.")

  const pid = Bun.spawnSync([
    "systemctl",
    "--user",
    "show",
    "--property=MainPID",
    "--value",
    SYSTEMD_UNIT,
  ])
  const caller = Number(pid.stdout.toString().trim())

  if (pid.exitCode !== 0 || caller !== process.ppid || caller <= 1) {
    throw new Error("This command must be called by the Vex user service.")
  }

  if (runningUnit(LEGACY_SYSTEMD_UNIT) || existsSync(LEGACY_UNIT_FILE)) {
    throw new Error("Update the runner service before uninstalling it from Vex.")
  }

  if (existsSync(UNIT_FILE)) {
    if (!run(["systemctl", "--user", "disable", SYSTEMD_UNIT])) {
      throw new Error("Could not disable the runner service.")
    }

    rmSync(UNIT_FILE, { force: true })
  }

  if (!run(["systemctl", "--user", "daemon-reload"])) {
    throw new Error("Could not reload the systemd user manager.")
  }
}

/** Finish unloading a launchd job whose service file was removed, including after a restart. */
export async function finishLaunchdUninstall(): Promise<boolean> {
  if (process.platform !== "darwin" || existsSync(PLIST_FILE) || !isLaunchdRunner(process.pid))
    return false

  const script = process.argv[1]

  if (script && !existsSync(MAC_INSTALL_LOCK)) {
    // The child holds the install lock while bootout stops the runner. Its own process group
    // survives launchd reaping the runner's group, so it can release the lock afterward.
    const child = spawn(
      process.execPath,
      ["--no-env-file", script, "unload-removed-launchd-service"],
      {
        detached: true,
        stdio: "ignore",
        timeout: 5_000,
      },
    )

    await once(child, "close").catch(() => undefined)
  }

  return true
}

/** Unload only the calling launchd job, serialized with a replacement install. */
export function unloadRemovedLaunchdService(): void {
  if (process.platform !== "darwin") return

  withMacInstallLock(() => {
    if (existsSync(PLIST_FILE) || !isLaunchdRunner(process.ppid)) return

    Bun.spawnSync(["/bin/launchctl", "bootout", launchdJob(LAUNCHD_LABEL)], { timeout: 2_000 })
  })
}
