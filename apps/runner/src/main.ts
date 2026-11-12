/**
 * Kriyabot's local runner CLI: runs CLI engine turns (Codex, Claude Code) on this machine, with its
 * own logins and files, for bots set to "Runs on: <this runner>". The desktop app runs the same
 * runner (`@kriyabot/runner`) without a terminal.
 *
 *   bun run runner pair <token> [--url http://localhost:3000] [--name "My Mac"]
 *   bun run runner [--root ~/kriyabot-workspace]
 *   bun run runner install [--root ~/kriyabot-workspace]   # start at login (launchd / systemd)
 *   bun run runner uninstall
 */
import { mkdirSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"
import { dirname, resolve as resolvePath } from "node:path"

import { scriptLauncher } from "@kriyabot/runner/adapter"
import { pairRunner } from "@kriyabot/runner/pair"
import { startRunner } from "@kriyabot/runner/runner"
import { errorMessage } from "@kriyabot/shared/errors"

import { CONFIG_FILE, DEFAULT_ROOT, flag, readConfig } from "./config"
import { installService, uninstallService } from "./service"

/** This runner's version, shown in Settings → Runners. */
const VERSION = "0.3.0"

async function pair(args: string[]): Promise<void> {
  const pairToken = args[0]

  if (!pairToken) {
    console.error("Usage: bun run runner pair <token> [--url URL] [--name NAME]")
    process.exit(1)
  }

  const name = flag(args, "name") ?? hostname()

  try {
    const config = await pairRunner({
      url: flag(args, "url") ?? "http://localhost:3000",
      pairToken,
      name,
    })

    mkdirSync(dirname(CONFIG_FILE), { recursive: true })
    writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), { mode: 0o600 })
  } catch (cause) {
    console.error(errorMessage(cause, "Pairing failed"))
    process.exit(1)
  }

  console.log(
    `Paired as "${name}". Start it with: bun run runner (or keep it running: bun run runner install)`,
  )
}

const [command, ...rest] = process.argv.slice(2)
const args = command ? [command, ...rest] : rest
const root = resolvePath(flag(args, "root") ?? DEFAULT_ROOT)

if (command === "pair") {
  await pair(rest)
} else if (command === "install") {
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
