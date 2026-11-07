import type { AcpBridge, AcpModel, AcpTurnResult } from "@kriyabot/engines/acp-client"
import type { PermissionAsk } from "@kriyabot/engines/acp-events"
import {
  FromRunner,
  type RunnerEngine,
  type RunnerSummary,
  type RunnerTurn,
  type ToRunner,
} from "@kriyabot/protocol/runner"
import { isString } from "@kriyabot/shared/guards"
import { DurableObject } from "cloudflare:workers"
import { z } from "zod"

/** How long a pairing code works. */
const PAIR_TTL_MS = 10 * 60_000

/** A turn with no word from its runner for this long fails (the runner may have hung). */
const TURN_SILENCE_MS = 10 * 60_000

const RunnerRow = z.object({
  id: z.string(),
  name: z.string(),
  token_hash: z.string(),
  engines: z.string(),
  created_at: z.int(),
  last_seen: z.int().nullable(),
})

type RunnerRow = z.infer<typeof RunnerRow>

/** A turn waiting on a runner: where its events go, and how it ends. */
interface PendingTurn {
  runnerId: string
  bridge: AcpBridge
  resolve: (result: AcpTurnResult) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

interface PendingModels {
  resolve: (models: AcpModel[]) => void
  reject: (error: Error) => void
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))

  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

function randomToken(bytes: number): string {
  const values = crypto.getRandomValues(new Uint8Array(bytes))

  return btoa(String.fromCharCode(...values))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "")
}

/** "K7Q2-9XFD": easy to read aloud and type. */
function pairCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  const values = crypto.getRandomValues(new Uint8Array(8))
  const chars = [...values].map((value) => alphabet[value % alphabet.length])

  return `${chars.slice(0, 4).join("")}-${chars.slice(4).join("")}`
}

/**
 * One per user (instance name = userId): the user's paired local runners, their live WebSockets,
 * and the turns relayed to them. Reached over DO RPC from the user's UserHub and BotAgents; the
 * runners themselves come in through `/runner/...` in the Worker entry.
 */
export class RunnerHub extends DurableObject<Env> {
  private readonly turns = new Map<string, PendingTurn>()
  private readonly asks = new Map<string, { turnId: string }>()
  private readonly modelRequests = new Map<string, PendingModels>()
  /** The caller's stop key → this hub's turn id, while the turn runs. */
  private readonly stopKeys = new Map<string, string>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    ctx.storage.sql.exec(`CREATE TABLE IF NOT EXISTS runners (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      token_hash TEXT NOT NULL,
      engines TEXT NOT NULL DEFAULT '[]',
      created_at INTEGER NOT NULL,
      last_seen INTEGER
    )`)
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS pair_codes (code TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)",
    )
  }

  // ── Pairing ───────────────────────────────────────────────────────────

  /** A one-time code (10 minutes) for `kriyabot-runner pair`. */
  createPairCode(): { code: string; expiresAt: number } {
    const code = pairCode()
    const expiresAt = Date.now() + PAIR_TTL_MS

    this.ctx.storage.sql.exec("DELETE FROM pair_codes WHERE expires_at < ?", Date.now())
    this.ctx.storage.sql.exec(
      "INSERT INTO pair_codes (code, expires_at) VALUES (?, ?)",
      code,
      expiresAt,
    )

    return { code, expiresAt }
  }

  /** Spends a pairing code: registers the runner and returns its secret, shown this once. */
  async pair(code: string, name: string): Promise<{ runnerId: string; secret: string } | null> {
    const [row] = this.ctx.storage.sql
      .exec("SELECT expires_at FROM pair_codes WHERE code = ?", code.toUpperCase())
      .toArray()

    this.ctx.storage.sql.exec("DELETE FROM pair_codes WHERE code = ?", code.toUpperCase())

    if (!row || Number(row.expires_at) < Date.now()) return null

    const runnerId = randomToken(9)
    const secret = randomToken(32)

    this.ctx.storage.sql.exec(
      "INSERT INTO runners (id, name, token_hash, created_at) VALUES (?, ?, ?, ?)",
      runnerId,
      name,
      await sha256(secret),
      Date.now(),
    )

    return { runnerId, secret }
  }

  listRunners(): RunnerSummary[] {
    const online = new Set(this.ctx.getWebSockets().flatMap((socket) => this.ctx.getTags(socket)))

    return this.rows().map((row) => ({
      id: row.id,
      name: row.name,
      engines: z.array(z.enum(["codex", "claude-code"])).parse(JSON.parse(row.engines)),
      online: online.has(row.id),
      lastSeenAt: row.last_seen,
      createdAt: row.created_at,
    }))
  }

  /** Forgets a runner: its token stops working and its connection closes. */
  deleteRunner(runnerId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM runners WHERE id = ?", runnerId)

    for (const socket of this.ctx.getWebSockets(runnerId)) socket.close(4001, "Runner removed")
  }

  // ── Connection ────────────────────────────────────────────────────────

  /** Whether a runner's id and secret match a paired runner: for its plain HTTPS calls. */
  async verifyRunner(runnerId: string, secret: string): Promise<boolean> {
    const row = this.rows().find((candidate) => candidate.id === runnerId)

    return Boolean(row && secret && row.token_hash === (await sha256(secret)))
  }

  /** `/runner/connect`: a runner's WebSocket, after its secret checks out. */
  override async fetch(request: Request): Promise<Response> {
    const runnerId = request.headers.get("x-runner-id") ?? ""
    const secret = request.headers.get("x-runner-secret") ?? ""
    const row = this.rows().find((candidate) => candidate.id === runnerId)

    if (!row || row.token_hash !== (await sha256(secret))) {
      return new Response("Unknown runner; pair it again", { status: 401 })
    }

    if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket", { status: 426 })
    }

    // One live connection per runner: a reconnect replaces the old one.
    for (const socket of this.ctx.getWebSockets(runnerId)) socket.close(4000, "Replaced")

    const pair = new WebSocketPair()

    this.ctx.acceptWebSocket(pair[1], [runnerId])
    this.touch(runnerId)

    return new Response(null, { status: 101, webSocket: pair[0] })
  }

  override webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): void {
    const [runnerId] = this.ctx.getTags(socket)
    let message: FromRunner

    try {
      message = FromRunner.parse(JSON.parse(isString(data) ? data : new TextDecoder().decode(data)))
    } catch {
      return
    }

    if (runnerId) this.touch(runnerId)

    switch (message.type) {
      case "hello": {
        this.ctx.storage.sql.exec(
          "UPDATE runners SET engines = ? WHERE id = ?",
          JSON.stringify(message.engines),
          runnerId,
        )
        break
      }

      case "turn.event": {
        const turn = this.turns.get(message.turnId)

        if (turn) {
          this.keepAlive(message.turnId)
          void turn.bridge.event(message.event)
        }

        break
      }

      case "permission.ask": {
        const turn = this.turns.get(message.turnId)

        if (!turn) break

        this.asks.set(message.askId, { turnId: message.turnId })

        const ask: PermissionAsk = message.ask

        void Promise.resolve(turn.bridge.permission(ask))
          .catch(() => false)
          .then((allow) => {
            this.asks.delete(message.askId)
            this.send(turn.runnerId, { type: "permission.result", askId: message.askId, allow })

            return allow
          })
        break
      }

      case "turn.done": {
        this.finish(message.turnId)?.resolve(message.result)
        break
      }

      case "turn.failed": {
        this.finish(message.turnId)?.reject(new Error(message.error))
        break
      }

      case "models.result": {
        const request = this.modelRequests.get(message.requestId)

        this.modelRequests.delete(message.requestId)

        if (message.error) request?.reject(new Error(message.error))
        else request?.resolve(message.models)

        break
      }
    }
  }

  override webSocketClose(socket: WebSocket): void {
    const [runnerId] = this.ctx.getTags(socket)

    // Its turns can no longer finish.
    for (const [turnId, turn] of this.turns) {
      if (turn.runnerId === runnerId) {
        this.finish(turnId)?.reject(new Error("The runner disconnected during the turn"))
      }
    }
  }

  // ── Work ──────────────────────────────────────────────────────────────

  /**
   * Runs one CLI turn on a runner (DO RPC from the bot's BotAgent): events and permission asks
   * go to `bridge` as they arrive; resolves with the turn's result.
   */
  runTurn(
    runnerId: string,
    turn: RunnerTurn,
    bridge: AcpBridge,
    stopKey: string,
  ): Promise<AcpTurnResult> {
    if (this.ctx.getWebSockets(runnerId).length === 0) {
      const name = this.rows().find((row) => row.id === runnerId)?.name ?? "This bot's runner"

      return Promise.reject(new Error(`${name} is offline. Start it with: bun run runner`))
    }

    const turnId = crypto.randomUUID()

    this.stopKeys.set(stopKey, turnId)

    return new Promise<AcpTurnResult>((resolve, reject) => {
      this.turns.set(turnId, {
        runnerId,
        bridge,
        resolve,
        reject,
        timer: setTimeout(() => this.expire(turnId), TURN_SILENCE_MS),
      })
      this.send(runnerId, { type: "turn.start", turnId, turn })
    })
  }

  /** Stops a turn started with this `stopKey`: the runner cancels its prompt. */
  stopTurn(stopKey: string): void {
    const turnId = this.stopKeys.get(stopKey)
    const turn = turnId ? this.turns.get(turnId) : undefined

    if (turnId && turn) this.send(turn.runnerId, { type: "turn.cancel", turnId })
  }

  /** The models an engine offers on a runner, asked of its CLI there. */
  listModels(runnerId: string, engineId: RunnerEngine): Promise<AcpModel[]> {
    const requestId = crypto.randomUUID()

    return new Promise<AcpModel[]>((resolve, reject) => {
      this.modelRequests.set(requestId, { resolve, reject })
      this.send(runnerId, { type: "models.list", requestId, engineId })
      setTimeout(() => {
        if (this.modelRequests.delete(requestId)) reject(new Error("The runner did not answer"))
      }, 30_000)
    })
  }

  /** An online runner that can run `engineId`, if any. */
  onlineRunnerFor(engineId: RunnerEngine): string | null {
    return (
      this.listRunners().find((runner) => runner.online && runner.engines.includes(engineId))?.id ??
      null
    )
  }

  // ── Helpers ───────────────────────────────────────────────────────────

  private rows(): RunnerRow[] {
    return this.ctx.storage.sql
      .exec("SELECT * FROM runners ORDER BY created_at")
      .toArray()
      .map((row) => RunnerRow.parse(row))
  }

  private send(runnerId: string, message: ToRunner): void {
    for (const socket of this.ctx.getWebSockets(runnerId)) socket.send(JSON.stringify(message))
  }

  private touch(runnerId: string): void {
    this.ctx.storage.sql.exec("UPDATE runners SET last_seen = ? WHERE id = ?", Date.now(), runnerId)
  }

  private keepAlive(turnId: string): void {
    const turn = this.turns.get(turnId)

    if (!turn) return

    clearTimeout(turn.timer)
    turn.timer = setTimeout(() => this.expire(turnId), TURN_SILENCE_MS)
  }

  private expire(turnId: string): void {
    this.finish(turnId)?.reject(new Error("The runner stopped answering"))
  }

  private finish(turnId: string): PendingTurn | null {
    const turn = this.turns.get(turnId)

    if (!turn) return null

    clearTimeout(turn.timer)
    this.turns.delete(turnId)

    for (const [key, id] of this.stopKeys) if (id === turnId) this.stopKeys.delete(key)

    return turn
  }
}
