/**
 * Vex's local runner CLI: runs CLI engine turns (Codex, Claude Code) on this machine, with its
 * own logins and files, for bots set to "Runs on: <this runner>". The desktop app runs the same
 * runner (`@vex/runner`) without a terminal.
 *
 *   bun run runner pair <token> [--url http://localhost:3000] [--name "My Mac"]
 *   bun run runner pair --device [--browser|--headless] [--url URL] [--name "My Mac"]
 *   bun run runner [--root ~/vex-workspace]
 *   bun run runner install [--root ~/vex-workspace]   # start at login (launchd / systemd)
 *   bun run runner uninstall
 *   bun run runner ci --image <pinned-local-image> [--once]
 */
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"
import { dirname, resolve as resolvePath } from "node:path"

import { errorMessage } from "@vex/core/utils/errors"
import type { AdapterLauncher } from "@vex/runner/adapter"
import type { RunnerConfig } from "@vex/runner/config"
import { pairRunner } from "@vex/runner/pair"
import { startRunner } from "@vex/runner/runner"

import { prepareAdapters } from "./adapter-runtime"
import {
  CONFIG_FILE,
  DEFAULT_ROOT,
  LEGACY_CONFIG_FILE,
  LEGACY_DEFAULT_ROOT,
  configFile,
  flag,
  readConfig,
  savedPairing,
} from "./config"
import { choosePairingMode, pairWithDevice } from "./device-pair"
import {
  canUninstallFromVex,
  disableRunningService,
  finishLaunchdUninstall,
  installService,
  requestServiceUninstall,
  RUNNER_REMOVED_EXIT_STATUS,
  savedServiceRoot,
  uninstallService,
  unloadRemovedLaunchdService,
} from "./service"
import { updateRunner, watchRunnerUpdates } from "./update"

/**
 * The folder to work in when `--root` is not given: the new default, unless the pre-rename folder
 * is the only one there is. A user who has been running bots in it keeps finding them.
 */
function defaultRoot(): string {
  if (existsSync(DEFAULT_ROOT) || !existsSync(LEGACY_DEFAULT_ROOT)) return DEFAULT_ROOT

  return LEGACY_DEFAULT_ROOT
}

/** This runner's version, shown in Settings → Computers. */
const VERSION = "0.3.5"

function saveConfig(config: RunnerConfig): void {
  const temporary = `${CONFIG_FILE}.${randomUUID()}.tmp`

  mkdirSync(dirname(CONFIG_FILE), { recursive: true, mode: 0o700 })

  try {
    writeFileSync(temporary, JSON.stringify(config, null, 2), { flag: "wx", mode: 0o600 })
    renameSync(temporary, CONFIG_FILE)
  } finally {
    rmSync(temporary, { force: true })
  }
}

/**
 * `pair --device`: approve this computer in a browser instead of pasting a code. The mode comes from
 * `--browser` or `--headless`, or from a question on the terminal.
 */
async function pairDevice(args: string[]): Promise<void> {
  const name = flag(args, "name") ?? hostname()

  try {
    const mode = await choosePairingMode(args)
    const config = await pairWithDevice({
      url: flag(args, "url") ?? "https://app.tryvex.cc",
      name,
      mode,
    })

    saveConfig(config)
  } catch (cause) {
    console.error(errorMessage(cause, "Pairing failed"))
    process.exit(1)
  }

  console.log(`Paired as "${name}".`)
}

async function pair(args: string[]): Promise<void> {
  if (args.includes("--device")) {
    const given = args.includes("--stdin") || (args[0] !== undefined && !args[0].startsWith("--"))

    if (given) {
      console.error("Pass a pairing code or --device, not both.")
      process.exit(1)
    }

    await pairDevice(args)

    return
  }

  const fromStdin = args[0] === "--stdin"
  const pairToken = fromStdin ? (await Bun.stdin.text()).trim() : args[0]

  if (!pairToken) {
    console.error(
      "Usage: bun run runner pair <token|--stdin|--device> [--browser|--headless] [--url URL] [--name NAME]",
    )
    process.exit(1)
  }

  const name = flag(args, "name") ?? hostname()

  try {
    const config = await pairRunner({
      url: flag(args, "url") ?? "http://localhost:3000",
      pairToken,
      name,
    })

    saveConfig(config)
  } catch (cause) {
    console.error(errorMessage(cause, "Pairing failed"))
    process.exit(1)
  }

  console.log(`Paired as "${name}".`)

  if (!fromStdin) console.log("Start it with bun run runner or bun run runner install.")
}

function checkPairedOrigin(config: RunnerConfig, origin: string): string {
  const current = new URL(config.url).origin

  if (current === origin) return current

  // Both hosts served the same runner registry before Vex moved to its app domain.
  if (current === "https://vex-api.kartik-9f9.workers.dev" && origin === "https://app.tryvex.cc")
    return origin

  throw new Error("This computer is paired with another Vex server. Use --repair to pair again.")
}

function configForOrigin(url: string | undefined): RunnerConfig {
  const config = readConfig()

  if (!url) return config

  const origin = checkPairedOrigin(config, new URL(url).origin)

  if (origin === new URL(config.url).origin) return config

  const updated = { ...config, url: origin }

  saveConfig(updated)

  return updated
}

const [command, ...rest] = process.argv.slice(2)
const args = command ? [command, ...rest] : rest
const root = flag(args, "root")

if (command === "--version" || command === "version") {
  console.log(VERSION)
} else if (command === "--help" || command === "-h" || command === "help") {
  console.log("Usage: vex <start|update|upgrade|pair|install|uninstall|ci> [options]")
} else if (command === "ci") {
  try {
    const { runCiCommand } = await import("./ci")

    await runCiCommand(rest)
  } catch (cause) {
    console.error(errorMessage(cause, "Could not run Vex CI"))
    process.exitCode = 1
  }
} else if (command === "update" || command === "upgrade") {
  try {
    await updateRunner(readConfig().url, rest)
  } catch (cause) {
    console.error(errorMessage(cause, "Could not update the runner"))
    process.exitCode = 1
  }
} else if (command === "pair") {
  await pair(rest)
} else if (command === "install-adapters") {
  try {
    prepareAdapters()
  } catch (cause) {
    console.error(errorMessage(cause, "Could not prepare the runner adapters"))
    process.exit(1)
  }
} else if (command === "pairing-status") {
  try {
    const config = savedPairing()

    if (!config) {
      // Installers use this exit code to start pairing. Other errors stop installation.
      process.exitCode = 10
    } else {
      checkPairedOrigin(config, new URL(flag(args, "url") ?? config.url).origin)
    }
  } catch (cause) {
    console.error(errorMessage(cause, "Could not check this computer's pairing"))
    process.exitCode = 1
  }
} else if (command === "install") {
  try {
    const workspace = resolvePath(root ?? savedServiceRoot() ?? defaultRoot())

    configForOrigin(flag(args, "url"))

    installService(workspace)
  } catch (cause) {
    console.error(errorMessage(cause, "Could not install the runner"))
    process.exit(1)
  }
} else if (command === "uninstall") {
  try {
    uninstallService()
    rmSync(CONFIG_FILE, { force: true })
    rmSync(LEGACY_CONFIG_FILE, { force: true })
    console.log("Uninstalled the runner service and cleared its local pairing.")
  } catch (cause) {
    console.error(errorMessage(cause, "Could not uninstall the runner"))
    process.exit(1)
  }
} else if (command === "uninstall-running-service") {
  try {
    const pairing = configFile()

    if (!pairing || readConfig().runnerId !== rest[0]) {
      throw new Error("The runner pairing changed. Try again from Vex.")
    }

    disableRunningService()
    rmSync(pairing)
  } catch (cause) {
    console.error(errorMessage(cause, "Could not uninstall the runner service"))
    process.exit(1)
  }
} else if (command === "unload-removed-launchd-service") {
  unloadRemovedLaunchdService()
} else {
  let config: RunnerConfig
  let launch: AdapterLauncher

  try {
    config = configForOrigin(flag(args, "url"))
    launch = prepareAdapters()
  } catch (cause) {
    console.error(errorMessage(cause, "Could not start the runner"))
    process.exit(1)
  }

  // launchd restarts failed jobs. Revocation ends its job successfully, while the
  // systemd unit and terminal callers retain the explicit removed exit status.
  const removedStatus =
    process.platform === "darwin" && args.includes("--launchd") ? 0 : RUNNER_REMOVED_EXIT_STATUS

  if (removedStatus === 0) {
    const serviceRemoved = await finishLaunchdUninstall()

    if (serviceRemoved) process.exit(0)
  }

  let uninstalled = false
  const uninstallFromVex = canUninstallFromVex()
    ? () => {
        requestServiceUninstall(config.runnerId)
        uninstalled = true
      }
    : undefined
  const runner = startRunner({
    config,
    root: resolvePath(root ?? defaultRoot()),
    version: VERSION,
    launch,
    ...(uninstallFromVex ? { uninstallService: uninstallFromVex } : {}),
    onRemoved: () => {
      if (!uninstalled) process.exit(removedStatus)

      void finishLaunchdUninstall().finally(() => process.exit(removedStatus))
    },
  })

  const stopUpdates = watchRunnerUpdates(runner, config.url)
  const shutdown = () => {
    stopUpdates()
    void runner.stop().then(() => process.exit(0))
  }

  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}
