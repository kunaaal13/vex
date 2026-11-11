/**
 * Kriyabot's local runner: runs CLI engine turns (Codex, Claude Code) on this machine, with its
 * own logins and files, for bots set to "Runs on: <this runner>".
 *
 *   bun run runner pair <token> [--url http://localhost:3000] [--name "My Mac"]
 *   bun run runner [--root ~/kriyabot-workspace]
 *   bun run runner install [--root ~/kriyabot-workspace]   # start at login (launchd / systemd)
 *   bun run runner uninstall
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { hostname } from "node:os"
import { dirname, join, relative, resolve as resolvePath } from "node:path"

import {
  type AcpBridge,
  listAcpModels,
  runAcpTurn,
  turnLaunchEnv,
} from "@kriyabot/engines/acp-client"
import type { PermissionAsk } from "@kriyabot/engines/acp-events"
import {
  RUNNER_PROTOCOL,
  RunnerCapability,
  RunnerEngine,
  type RunnerTurn,
  type ToRunner,
} from "@kriyabot/protocol/runner"
import { errorMessage } from "@kriyabot/shared/errors"
import { z } from "zod"

import { adapterPath, type RunningAdapter, spawnAdapter, stopAllAdapters } from "./adapter"
import { CONFIG_FILE, type Config, DEFAULT_ROOT, flag, readConfig } from "./config"
import { RunnerConnection } from "./connection"
import { installService, uninstallService } from "./service"
import { TurnLog, type UnnumberedTurnMessage } from "./turn-log"

/** This runner's version, shown in Settings → Runners. */
const VERSION = "0.2.0"

/**
 * How long an ended turn's last messages wait for the hub's ack before they are dropped anyway
 * (the hub may have given up on the turn while this runner was offline).
 */
const ENDED_TURN_TTL_MS = 15 * 60_000

/**
 * Where each CLI looks for project skills in its working folder. Project skills, so the user's own
 * `~/.codex` and `~/.claude` skills stay as they are.
 */
const SKILLS_DIRS: Record<RunnerEngine, string> = {
  codex: ".agents/skills",
  "claude-code": ".claude/skills",
}

/** A turn this runner is running, or has ended but not yet heard the hub acknowledge. */
interface LiveTurn {
  log: TurnLog
  stop: AbortController
  /** Permission asks waiting for Kriyabot's answer (an approval card), by ask id. */
  asks: Map<string, (allow: boolean) => void>
}

/** Writes the bot's skills into its folder, replacing the last turn's (Kriyabot owns this dir). */
function writeSkills(engine: RunnerEngine, cwd: string, skills: RunnerTurn["skills"]): void {
  const dir = join(cwd, SKILLS_DIRS[engine])

  rmSync(dir, { recursive: true, force: true })

  for (const skill of skills) {
    const folder = join(dir, skill.name)

    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, "SKILL.md"), skill.markdown)

    // Its references and scripts beside it; a path that would leave the folder is skipped.
    for (const file of skill.files) {
      const target = resolvePath(folder, file.path)
      const inside = relative(folder, target)

      if (!inside || inside.startsWith("..")) continue

      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, file.content)
    }
  }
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
  console.log(
    `Paired as "${name}". Start it with: bun run runner (or keep it running: bun run runner install)`,
  )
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

/**
 * Runs the runner: one kept-alive connection to Kriya, and the turns it hands over. A turn keeps
 * running while the connection is down; its messages wait in its {@link TurnLog} and are replayed
 * once the hub welcomes the next connection.
 */
function serve(config: Config, root: string): void {
  const turns = new Map<string, LiveTurn>()

  const connection = new RunnerConnection(config, {
    hello: () => ({
      type: "hello",
      name: config.name,
      engines: RunnerEngine.options.filter((engine) => adapterPath(engine)),
      version: VERSION,
      protocol: RUNNER_PROTOCOL,
      capabilities: RunnerCapability.options,
      turns: [...turns.values()].map((turn) => ({
        turnId: turn.log.turnId,
        seq: turn.log.lastSeq,
        asks: [...turn.asks.keys()],
      })),
    }),
    welcome: (message) => {
      for (const { turnId, seq } of message.resume) {
        const turn = turns.get(turnId)

        if (!turn) continue

        for (const pending of turn.log.after(seq)) connection.send(pending)

        settleIfDone(turnId)
      }

      for (const turnId of message.drop) drop(turnId)
    },
    message: (message) => onMessage(message),
    removed: () => {
      console.error("This runner was removed in Kriya. Pair it again to use it.")
      void shutdown(1)
    },
  })

  /** Numbers a turn message, keeps it for replay, and sends it now if the hub is listening. */
  function emit(turnId: string, message: UnnumberedTurnMessage): void {
    const turn = turns.get(turnId)

    if (!turn) return

    const numbered = turn.log.append(message)

    if (connection.attached) connection.send(numbered)
  }

  /** Forgets a turn whose last message the hub has. */
  function settleIfDone(turnId: string): void {
    if (turns.get(turnId)?.log.settled) turns.delete(turnId)
  }

  /** Stops and forgets a turn the hub gave up on. */
  function drop(turnId: string): void {
    const turn = turns.get(turnId)

    if (!turn) return

    turns.delete(turnId)
    turn.stop.abort()

    // Release the CLI from any ask nobody will answer now.
    for (const answer of turn.asks.values()) answer(false)
  }

  function onMessage(message: Exclude<ToRunner, { type: "welcome" | "pong" }>): void {
    switch (message.type) {
      case "turn.start": {
        // The hub resends a start it never heard back on; once is enough.
        if (!turns.has(message.turnId)) void runTurn(message.turnId, message.turn)

        break
      }

      case "turn.cancel": {
        turns.get(message.turnId)?.stop.abort()
        break
      }

      case "permission.result": {
        for (const turn of turns.values()) {
          const answer = turn.asks.get(message.askId)

          if (!answer) continue

          turn.asks.delete(message.askId)
          answer(message.allow)
        }

        break
      }

      case "turn.ack": {
        turns.get(message.turnId)?.log.ack(message.seq)
        settleIfDone(message.turnId)
        break
      }

      case "models.list": {
        void listModels(message.requestId, message.engineId)
        break
      }
    }
  }

  async function runTurn(turnId: string, turn: RunnerTurn): Promise<void> {
    const cwd = join(root, turn.folder)

    const live: LiveTurn = {
      log: new TurnLog(turnId),
      stop: new AbortController(),
      asks: new Map(),
    }

    let adapter: RunningAdapter | null = null

    turns.set(turnId, live)
    console.log(`Turn ${turnId.slice(0, 8)}: ${turn.engineId} in ${cwd}`)

    try {
      mkdirSync(cwd, { recursive: true })
      writeSkills(turn.engineId, cwd, turn.skills)
      await writeAttachments(config, cwd, turn.attachments)
      adapter = spawnAdapter(turn.engineId, cwd, turnLaunchEnv(turn.engineId, turn.model))

      const bridge: AcpBridge = {
        event: (engineEvent) => emit(turnId, { type: "turn.event", turnId, event: engineEvent }),
        permission: (ask: PermissionAsk) =>
          new Promise<boolean>((resolve) => {
            const askId = crypto.randomUUID()

            live.asks.set(askId, resolve)
            emit(turnId, { type: "permission.ask", turnId, askId, ask })
          }),
      }

      const result = await runAcpTurn(adapter.io, { ...turn, cwd }, bridge, live.stop.signal)

      emit(turnId, { type: "turn.done", turnId, result })
    } catch (cause) {
      emit(turnId, { type: "turn.failed", turnId, error: errorMessage(cause, "The turn failed") })
    } finally {
      // The adapter's whole process group: the CLI and anything it started.
      adapter?.stop()
      settleIfDone(turnId)
      setTimeout(() => {
        if (turns.get(turnId) === live) turns.delete(turnId)
      }, ENDED_TURN_TTL_MS).unref()
    }
  }

  async function listModels(requestId: string, engine: RunnerEngine): Promise<void> {
    let adapter: RunningAdapter | null = null

    try {
      adapter = spawnAdapter(engine, root)

      const models = await listAcpModels(adapter.io, root)

      connection.send({ type: "models.result", requestId, models })
    } catch (cause) {
      connection.send({
        type: "models.result",
        requestId,
        models: [],
        error: errorMessage(cause, "Could not list models"),
      })
    } finally {
      adapter?.stop()
    }
  }

  connection.start()
}

/** Ends the CLIs this runner started (they lead their own process groups), then exits. */
async function shutdown(code: number): Promise<void> {
  await stopAllAdapters()
  process.exit(code)
}

const [command, ...rest] = Bun.argv.slice(2)
const args = command ? [command, ...rest] : rest
const root = resolvePath(flag(args, "root") ?? DEFAULT_ROOT)

if (command === "pair") {
  await pair(rest)
} else if (command === "install") {
  installService(root)
} else if (command === "uninstall") {
  uninstallService()
} else {
  mkdirSync(root, { recursive: true })
  process.on("SIGINT", () => void shutdown(0))
  process.on("SIGTERM", () => void shutdown(0))
  serve(readConfig(), root)
}
