/**
 * Kriyabot's local runner: runs CLI engine turns (Codex, Claude Code) on this machine, with its
 * own logins and files, for bots set to "Runs on: <this runner>".
 *
 *   bun run runner pair <token> [--url http://localhost:3000] [--name "My Mac"]
 *   bun run runner [--root ~/kriyabot-workspace]
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir, hostname } from "node:os"
import { dirname, join, relative, resolve as resolvePath } from "node:path"

import { type AcpBridge, listAcpModels, runAcpTurn } from "@kriyabot/engines/acp-client"
import type { PermissionAsk } from "@kriyabot/engines/acp-events"
import { FromRunner, RunnerEngine, type RunnerTurn, ToRunner } from "@kriyabot/protocol/runner"
import { errorMessage } from "@kriyabot/shared/errors"
import { z } from "zod"

const VERSION = "0.1.0"
const CONFIG_FILE = join(homedir(), ".kriyabot", "runner.json")
const DEFAULT_ROOT = join(homedir(), "kriyabot-workspace")

/** The ACP adapter each engine runs, from this package's dependencies. */
const ADAPTERS: Record<RunnerEngine, string> = {
  codex: "codex-acp",
  "claude-code": "claude-agent-acp",
}

/**
 * Where each CLI looks for project skills in its working folder. Project skills, so the user's own
 * `~/.codex` and `~/.claude` skills stay as they are.
 */
const SKILLS_DIRS: Record<RunnerEngine, string> = {
  codex: ".agents/skills",
  "claude-code": ".claude/skills",
}

/** Writes the bot's skills into its folder, replacing the last turn's (Kriyabot owns this dir). */
function writeSkills(engine: RunnerEngine, cwd: string, skills: RunnerTurn["skills"]): void {
  const dir = join(cwd, SKILLS_DIRS[engine])

  rmSync(dir, { recursive: true, force: true })

  for (const skill of skills) {
    mkdirSync(join(dir, skill.name), { recursive: true })
    writeFileSync(join(dir, skill.name, "SKILL.md"), skill.markdown)
  }
}

const Config = z.object({
  url: z.string(),
  userId: z.string(),
  runnerId: z.string(),
  secret: z.string(),
  name: z.string(),
})

type Config = z.infer<typeof Config>

function flag(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`)

  return index === -1 ? undefined : args[index + 1]
}

/** The adapter's executable in node_modules/.bin, if installed. */
function adapterPath(engine: RunnerEngine): string | null {
  for (let dir = import.meta.dir; dir !== dirname(dir); dir = dirname(dir)) {
    const candidate = join(dir, "node_modules", ".bin", ADAPTERS[engine])

    if (existsSync(candidate)) return candidate
  }

  return null
}

/** Starts an engine's ACP adapter in `cwd`, as web streams for the ACP client. */
function spawnAdapter(engine: RunnerEngine, cwd: string) {
  const path = adapterPath(engine)

  if (!path) throw new Error(`${ADAPTERS[engine]} is not installed next to the runner`)

  mkdirSync(cwd, { recursive: true })

  const process = Bun.spawn([path], {
    cwd,
    env: Bun.env,
    stdin: "pipe",
    stdout: "pipe",
    // The adapter's own logs, straight to this terminal.
    stderr: "inherit",
  })
  const stdin = new WritableStream<Uint8Array>({
    async write(chunk) {
      await process.stdin.write(chunk)
      await process.stdin.flush()
    },
    async close() {
      await process.stdin.end()
    },
  })

  return { process, io: { stdin, stdout: process.stdout } }
}

// ── pair ────────────────────────────────────────────────────────────────

async function pair(args: string[]): Promise<void> {
  const pairToken = args[0]
  const url = (flag(args, "url") ?? "http://localhost:3000").replace(/\/+$/, "")
  const name = flag(args, "name") ?? hostname()

  if (!pairToken) {
    console.error("Usage: bun run runner pair <token> [--url URL] [--name NAME]")
    process.exit(1)
  }

  const response = await fetch(`${url}/runner/pair`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ pairToken, name }),
  })
  const body = z
    .object({ userId: z.string(), runnerId: z.string(), secret: z.string() })
    .or(z.object({ error: z.string() }))
    .parse(await response.json())

  if ("error" in body) {
    console.error(body.error)
    process.exit(1)
  }

  mkdirSync(dirname(CONFIG_FILE), { recursive: true })
  writeFileSync(CONFIG_FILE, JSON.stringify({ url, name, ...body }, null, 2), { mode: 0o600 })
  console.log(`Paired as "${name}". Start it with: bun run runner`)
}

// ── run ─────────────────────────────────────────────────────────────────

/**
 * Downloads the files attached to a turn's message into the bot's folder. Each path comes from
 * Kriyabot as `attachments/<seq>/<name>`; one that would land outside `cwd` is refused.
 */
async function writeAttachments(
  config: Config,
  cwd: string,
  attachments: RunnerTurn["attachments"],
): Promise<void> {
  for (const attachment of attachments) {
    const target = resolvePath(cwd, attachment.path)
    const inside = relative(cwd, target)

    if (inside.startsWith("..") || inside === target) {
      throw new Error(`Refused an attachment path outside the bot's folder: ${attachment.path}`)
    }

    const response = await fetch(`${config.url}/runner/attachments/${attachment.id}`, {
      headers: { Authorization: `Bearer ${config.userId}.${config.runnerId}.${config.secret}` },
    })

    if (!response.ok) {
      throw new Error(`Could not download ${attachment.path} (HTTP ${response.status})`)
    }

    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, new Uint8Array(await response.arrayBuffer()))
  }
}

function readConfig(): Config {
  if (!existsSync(CONFIG_FILE)) {
    console.error("Not paired yet. In Kriyabot: Settings → Runners → Add runner.")
    process.exit(1)
  }

  return Config.parse(JSON.parse(readFileSync(CONFIG_FILE, "utf8")))
}

function connect(config: Config, root: string, attempt = 0): void {
  const engines = RunnerEngine.options.filter((engine) => adapterPath(engine))
  const socket = new WebSocket(`${config.url.replace(/^http/, "ws")}/runner/connect`, {
    headers: { Authorization: `Bearer ${config.userId}.${config.runnerId}.${config.secret}` },
  })
  /** Permission asks waiting for Kriyabot's answer (an approval card). */
  const asks = new Map<string, (allow: boolean) => void>()
  /** Running turns, to cancel one when Kriyabot says stop. */
  const stops = new Map<string, AbortController>()
  const send = (message: FromRunner) => socket.send(JSON.stringify(FromRunner.parse(message)))

  socket.addEventListener("open", () => {
    attempt = 0
    send({ type: "hello", name: config.name, engines, version: VERSION })
    console.log(
      `Connected to ${config.url} as "${config.name}" (${engines.join(", ") || "no engines"})`,
    )
  })

  socket.addEventListener("message", (event) => {
    const message = ToRunner.safeParse(JSON.parse(String(event.data)))

    if (!message.success) return

    const data = message.data

    if (data.type === "turn.cancel") {
      stops.get(data.turnId)?.abort()
    } else if (data.type === "permission.result") {
      asks.get(data.askId)?.(data.allow)
      asks.delete(data.askId)
    } else if (data.type === "turn.start") {
      void runTurn(data.turnId, data.turn)
    } else {
      void listModels(data.requestId, data.engineId)
    }
  })

  socket.addEventListener("close", (event) => {
    if (event.code === 4001) {
      console.error("This runner was removed in Kriyabot. Pair it again to use it.")
      process.exit(1)
    }

    const wait = Math.min(30_000, 1000 * 2 ** attempt)

    console.log(`Disconnected; retrying in ${wait / 1000}s`)
    setTimeout(() => connect(config, root, attempt + 1), wait)
  })

  async function runTurn(turnId: string, turn: RunnerTurn): Promise<void> {
    const cwd = join(root, turn.folder)
    let spawned: ReturnType<typeof spawnAdapter> | null = null

    console.log(`Turn ${turnId.slice(0, 8)}: ${turn.engineId} in ${cwd}`)

    try {
      mkdirSync(cwd, { recursive: true })
      writeSkills(turn.engineId, cwd, turn.skills)
      await writeAttachments(config, cwd, turn.attachments)
      spawned = spawnAdapter(turn.engineId, cwd)

      const bridge: AcpBridge = {
        event: (engineEvent) => send({ type: "turn.event", turnId, event: engineEvent }),
        permission: (ask: PermissionAsk) =>
          new Promise<boolean>((resolve) => {
            const askId = crypto.randomUUID()

            asks.set(askId, resolve)
            send({ type: "permission.ask", turnId, askId, ask })
          }),
      }
      const stop = new AbortController()

      stops.set(turnId, stop)

      const result = await runAcpTurn(spawned.io, { ...turn, cwd }, bridge, stop.signal)

      send({ type: "turn.done", turnId, result })
    } catch (cause) {
      send({ type: "turn.failed", turnId, error: errorMessage(cause, "The turn failed") })
    } finally {
      stops.delete(turnId)
      spawned?.process.kill()
    }
  }

  async function listModels(requestId: string, engine: RunnerEngine): Promise<void> {
    let spawned: ReturnType<typeof spawnAdapter> | null = null

    try {
      spawned = spawnAdapter(engine, root)
      send({
        type: "models.result",
        requestId,
        models: await listAcpModels(spawned.io, root),
      })
    } catch (cause) {
      send({
        type: "models.result",
        requestId,
        models: [],
        error: errorMessage(cause, "Could not list models"),
      })
    } finally {
      spawned?.process.kill()
    }
  }
}

const [command, ...rest] = Bun.argv.slice(2)

if (command === "pair") {
  await pair(rest)
} else {
  const args = command ? [command, ...rest] : rest
  const root = flag(args, "root") ?? DEFAULT_ROOT

  mkdirSync(root, { recursive: true })
  connect(readConfig(), root)
}
