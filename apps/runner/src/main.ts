/**
 * Vex's local runner CLI: runs CLI engine turns (Codex, Claude Code) on this machine, with its
 * own logins and files, for bots set to "Runs on: <this runner>". The desktop app runs the same
 * runner (`@vex/runner`) without a terminal.
 *
 *   bun run runner pair <token> [--url http://localhost:3000] [--name "My Mac"]
 *   bun run runner [--root ~/vex-workspace]
 *   bun run runner install [--root ~/vex-workspace]   # start at login (launchd / systemd)
 *   bun run runner uninstall
 */
import { randomUUID } from "node:crypto"
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"
import { dirname, resolve as resolvePath } from "node:path"

import { errorMessage } from "@vex/core/utils/errors"
import { scriptLauncher } from "@vex/runner/adapter"
import { pairRunner } from "@vex/runner/pair"
import { startRunner } from "@vex/runner/runner"

import { CONFIG_FILE, DEFAULT_ROOT, LEGACY_DEFAULT_ROOT, flag, readConfig } from "./config"
import { installService, uninstallService } from "./service"

/**
 * The folder to work in when `--root` is not given: the new default, unless the pre-rename folder
 * is the only one there is. A user who has been running bots in it keeps finding them.
 */
function defaultRoot(): string {
  if (existsSync(DEFAULT_ROOT) || !existsSync(LEGACY_DEFAULT_ROOT)) return DEFAULT_ROOT

  return LEGACY_DEFAULT_ROOT
}

/** This runner's version, shown in Settings → Runners. */
const VERSION = "0.3.0"

async function pair(args: string[]): Promise<void> {
  const fromStdin = args[0] === "--stdin"
  const pairToken = fromStdin ? (await Bun.stdin.text()).trim() : args[0]

  if (!pairToken) {
    console.error("Usage: bun run runner pair <token|--stdin> [--url URL] [--name NAME]")
    process.exit(1)
  }

  const name = flag(args, "name") ?? hostname()

  try {
    const config = await pairRunner({
      url: flag(args, "url") ?? "http://localhost:3000",
      pairToken,
      name,
    })

    const temporary = `${CONFIG_FILE}.${randomUUID()}.tmp`

    mkdirSync(dirname(CONFIG_FILE), { recursive: true, mode: 0o700 })

    try {
      writeFileSync(temporary, JSON.stringify(config, null, 2), { flag: "wx", mode: 0o600 })
      renameSync(temporary, CONFIG_FILE)
    } finally {
      rmSync(temporary, { force: true })
    }
  } catch (cause) {
    console.error(errorMessage(cause, "Pairing failed"))
    process.exit(1)
  }

  console.log(`Paired as "${name}".`)

  if (!fromStdin) console.log("Start it with bun run runner or bun run runner install.")
}

const [command, ...rest] = process.argv.slice(2)
const args = command ? [command, ...rest] : rest
const root = resolvePath(flag(args, "root") ?? defaultRoot())

if (command === "pair") {
  await pair(rest)
} else if (command === "install") {
  const url = flag(args, "url")

  if (url && new URL(readConfig().url).origin !== url) {
    console.error("This computer is paired with another Vex server.")
    process.exit(1)
  }

  installService(root)
} else if (command === "uninstall") {
  uninstallService()
} else {
  const runner = startRunner({
    config: readConfig(),
    root,
    version: VERSION,
    launch: scriptLauncher(),
    onRemoved: () => process.exit(1),
  })

  const shutdown = () => void runner.stop().then(() => process.exit(0))

  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}
