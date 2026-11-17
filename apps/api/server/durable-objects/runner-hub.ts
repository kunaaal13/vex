import type { PermissionAsk } from "@vex/core/engines/acp-events"
import { cliScope } from "@vex/core/engines/cli-scope"
import type { RestoreResult } from "@vex/core/protocol/engine-event"
import { PreviewViewInput, type ViewPreview } from "@vex/core/protocol/html-view"
import {
  type DirListing,
  type GitResult,
  ListDirsInput,
  type WorktreeRemoval,
} from "@vex/core/protocol/projects"
import {
  FromRunner,
  MIN_RUNNER_PROTOCOL,
  RUNNER_PING,
  RUNNER_PONG,
  type RunnerCapability,
  RunnerEngine,
  RunnerGitInput,
  RunnerRestoreInput,
  RunnerWorktreeRemoveInput,
  type RunnerSummary,
  type RunnerTurn,
  type RunnerTurnMessage,
  type SteerOutcome,
  type ToRunner,
} from "@vex/core/protocol/runner"
import { isNull, isString, isUndefined } from "@vex/core/shared/guards"
import type { AcpBridge, AcpModel, AcpTurnResult } from "@vex/engines/acp-client"
import { isDisabled } from "@vex/server/auth/usage"
import { DurableObject } from "cloudflare:workers"
import { z } from "zod"

/** How long a pairing code works. */
const PAIR_TTL_MS = 10 * 60_000

/** A turn with no word from its runner for this long fails (the runner may have hung). */
const TURN_SILENCE_MS = 10 * 60_000

/**
 * A turn whose runner disconnected fails if the runner is not back within this long. Until then
 * the runner keeps the turn going and replays what the hub missed when it reconnects.
 */
const OFFLINE_GRACE_MS = 3 * 60_000

/** The hub acknowledges a turn's messages every this many, so the runner can free its buffer. */
const ACK_EVERY = 32

const RunnerRow = z.object({
  id: z.string(),
  name: z.string(),
  token_hash: z.string(),
  engines: z.string(),
  version: z.string().nullable(),
  protocol: z.int(),
  capabilities: z.string(),
  created_at: z.int(),
  last_seen: z.int().nullable(),
})

type RunnerRow = z.infer<typeof RunnerRow>

/** A turn waiting on a runner: where its events go, how far it got, and how it ends. */
interface PendingTurn {
  runnerId: string
  /** The turn as sent, to send again if the runner never got it. */
  turn: RunnerTurn
  bridge: AcpBridge
  resolve: (result: AcpTurnResult) => void
  reject: (error: Error) => void
  /** The last message `seq` taken from the runner; anything at or below it is a replay. */
  seq: number
  /** The last `seq` acknowledged to the runner. */
  acked: number
  /** Permission answers given, by ask id: resent when the runner reconnects still waiting. */
  answers: Map<string, boolean>
  /** Whether the user stopped it: resent as `turn.cancel` when the runner reconnects. */
  cancelled: boolean
  silence: ReturnType<typeof setTimeout>
  /** Running while the runner is disconnected; the turn fails when it fires. */
  offline: ReturnType<typeof setTimeout> | null
}

/** The text of an old runner's "update me" error, named so Settings and turns say the same. */
function updateHint(name: string, version: string | null): string {
  const which = version ? `version ${version}` : "an old version"

  return `${name} runs ${which} of the runner, which this Vex no longer supports. Update it: in the Vex folder on that computer run git pull && bun install, then restart the runner.`
}

/** How long a steer waits for the runner's answer before the bot falls back to stop-and-rerun. */
const STEER_ANSWER_MS = 10_000

interface PendingModels {
  resolve: (models: AcpModel[]) => void
  reject: (error: Error) => void
}

interface PendingRestore {
  resolve: (result: RestoreResult) => void
  reject: (error: Error) => void
}

/** How long a restore waits for the runner's answer. */
const RESTORE_ANSWER_MS = 60_000

interface PendingPreview {
  resolve: (preview: ViewPreview) => void
  reject: (error: Error) => void
}

/** How long a desktop app has to load and measure a view. */
const PREVIEW_ANSWER_MS = 30_000

/** How long a folder listing waits for the runner's answer. */
const LIST_ANSWER_MS = 15_000

/** How long a git action (a push, a pull request) waits for the runner's answer. */
const GIT_ANSWER_MS = 120_000

/** A runner's answer to one of the hub's requests (folder listings, git actions). */
type RunnerAnswer = Extract<FromRunner, { type: "dirs.listed" | "worktree.removed" | "git.result" }>

interface PendingRequest {
  resolve: (answer: RunnerAnswer) => void
  reject: (error: Error) => void
}

/** What an outdated runner is told when it lacks a feature, by what it would have done. */
function tooOld(name: string, doing: string): string {
  return `${name} is too old to ${doing}. Update it: in the Vex folder on that computer run git pull && bun install, then restart the runner (the desktop app updates itself).`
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
  private readonly modelRequests = new Map<string, PendingModels>()
  /** Restores sent to a runner, waiting for its `files.restored`, by request id. */
  private readonly restoreRequests = new Map<string, PendingRestore>()
  /** Views sent to a desktop app to check, waiting for its `view.previewed`, by request id. */
  private readonly previewRequests = new Map<string, PendingPreview>()
  /** Other requests sent to a runner (folder listings), waiting for its answer, by request id. */
  private readonly requests = new Map<string, PendingRequest>()
  /** Steers sent to a runner, waiting for its `turn.steered`, by steer id. */
  private readonly steerRequests = new Map<string, (outcome: SteerOutcome) => void>()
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

    // Columns added after the table first shipped; SQLite has no ADD COLUMN IF NOT EXISTS.
    const columns = new Set(
      ctx.storage.sql
        .exec("PRAGMA table_info(runners)")
        .toArray()
        .map((column) => z.object({ name: z.string() }).parse(column).name),
    )

    if (!columns.has("version")) ctx.storage.sql.exec("ALTER TABLE runners ADD COLUMN version TEXT")

    if (!columns.has("protocol")) {
      ctx.storage.sql.exec("ALTER TABLE runners ADD COLUMN protocol INTEGER NOT NULL DEFAULT 1")
    }

    if (!columns.has("capabilities")) {
      ctx.storage.sql.exec("ALTER TABLE runners ADD COLUMN capabilities TEXT NOT NULL DEFAULT '[]'")
    }

    // Keepalive pings are answered without waking the hub from hibernation.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(RUNNER_PING, RUNNER_PONG))
    ctx.storage.sql.exec(
      "CREATE TABLE IF NOT EXISTS pair_codes (code TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)",
    )
  }

  // ── Pairing ───────────────────────────────────────────────────────────

  /** A one-time code (10 minutes) for `kriyabot-runner pair`. */
  createPairCode() {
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

  /** The paired runners for Settings: online state, version, and whether each needs an update. */
  listRunners(): RunnerSummary[] {
    return this.rows().map((row) => {
      const sockets = this.ctx.getWebSockets(row.id)

      // A ping answered by auto-response does not wake the hub to touch `last_seen`.
      const pinged = sockets
        .map((socket) => this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0)
        .reduce((latest, time) => Math.max(latest, time), 0)

      const lastSeenAt = Math.max(row.last_seen ?? 0, pinged)

      return {
        id: row.id,
        name: row.name,
        engines: z.array(RunnerEngine).catch([]).parse(JSON.parse(row.engines)),
        online: sockets.length > 0,
        version: row.version,
        outdated: this.outdated(row),
        capabilities: z.array(z.string()).catch([]).parse(JSON.parse(row.capabilities)),
        lastSeenAt: lastSeenAt > 0 ? lastSeenAt : null,
        createdAt: row.created_at,
      }
    })
  }

  /** Forgets a runner: its token stops working and its connection closes. */
  deleteRunner(runnerId: string): void {
    this.ctx.storage.sql.exec("DELETE FROM runners WHERE id = ?", runnerId)

    for (const socket of this.ctx.getWebSockets(runnerId)) socket.close(4001, "Runner removed")
  }

  /** Disconnects paired runners when their account is disabled. */
  disconnectAccount(): void {
    for (const socket of this.ctx.getWebSockets()) socket.close(1008, "Account disabled")
  }

  // ── Connection ────────────────────────────────────────────────────────

  /** Whether a runner's id and secret match a paired runner: for its plain HTTPS calls. */
  async verifyRunner(runnerId: string, secret: string): Promise<boolean> {
    const row = this.rows().find((candidate) => candidate.id === runnerId)

    return Boolean(row && secret && row.token_hash === (await sha256(secret)))
  }

  /** `/runner/connect`: a runner's WebSocket, after its secret checks out. */
  override async fetch(request: Request): Promise<Response> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const runnerId = request.headers.get("x-runner-id") ?? ""
      const secret = request.headers.get("x-runner-secret") ?? ""
      const row = this.rows().find((candidate) => candidate.id === runnerId)

      if (!row || row.token_hash !== (await sha256(secret))) {
        return new Response("Unknown runner; pair it again", { status: 401 })
      }

      const userId = request.headers.get("x-runner-user")

      if (!userId || (await isDisabled(this.env.DB, userId))) {
        return new Response("Unauthorized", { status: 401 })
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
    })
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      const userId = this.ctx.id.name
      const disabled = !userId || (await isDisabled(this.env.DB, userId).catch(() => true))

      if (disabled) {
        socket.close(1008, "Account unavailable")

        return
      }

      this.handleMessage(socket, data)
    })
  }

  private handleMessage(socket: WebSocket, data: string | ArrayBuffer): void {
    const [runnerId = ""] = this.ctx.getTags(socket)
    let message: FromRunner

    try {
      message = FromRunner.parse(JSON.parse(isString(data) ? data : new TextDecoder().decode(data)))
    } catch {
      return
    }

    this.touch(runnerId)

    switch (message.type) {
      case "hello": {
        this.hello(runnerId, message)
        break
      }

      case "turn.event": {
        const turn = this.take(runnerId, message)

        if (turn) void turn.bridge.event(message.event)

        break
      }

      case "permission.ask": {
        const turn = this.take(runnerId, message)

        if (!turn) break

        // Runners before `scope` existed: the hub narrows the ask itself (paths stay as given).
        const ask: PermissionAsk = {
          ...message.ask,
          scope:
            message.ask.scope ??
            cliScope({
              kind: message.ask.kind,
              title: message.ask.title,
              rawInput: message.ask.input,
              location: null,
              cwd: "",
            }),
          diffs: message.ask.diffs ?? [],
          parentCallId: message.ask.parentCallId ?? null,
        }

        void Promise.resolve(turn.bridge.permission(ask))
          .catch(() => false)
          .then((allow) => {
            turn.answers.set(message.askId, allow)
            this.send(turn.runnerId, { type: "permission.result", askId: message.askId, allow })

            return allow
          })
        break
      }

      case "turn.done": {
        const turn = this.take(runnerId, message)

        if (turn) this.finish(message.turnId)?.resolve(message.result)

        break
      }

      case "turn.failed": {
        const turn = this.take(runnerId, message)

        if (turn) this.finish(message.turnId)?.reject(new Error(message.error))

        break
      }

      case "turn.steered": {
        this.steerRequests.get(message.steerId)?.(message.outcome)
        this.steerRequests.delete(message.steerId)
        break
      }

      case "models.result": {
        const request = this.modelRequests.get(message.requestId)

        this.modelRequests.delete(message.requestId)

        if (message.error) request?.reject(new Error(message.error))
        else request?.resolve(message.models)

        break
      }

      case "files.restored": {
        const request = this.restoreRequests.get(message.requestId)

        this.restoreRequests.delete(message.requestId)

        if (message.result) request?.resolve(message.result)
        else request?.reject(new Error(message.error ?? "The runner could not restore the files"))

        break
      }

      case "view.previewed": {
        const request = this.previewRequests.get(message.requestId)

        this.previewRequests.delete(message.requestId)

        if (message.preview) request?.resolve(message.preview)
        else request?.reject(new Error(message.error ?? "The desktop app could not check the view"))

        break
      }

      case "dirs.listed":
      case "worktree.removed":
      case "git.result": {
        this.requests.get(message.requestId)?.resolve(message)
        this.requests.delete(message.requestId)
        break
      }

      case "ping": {
        // Normally answered by auto-response; this covers a ping that reached the handler anyway.
        socket.send(RUNNER_PONG)
        break
      }
    }
  }

  override webSocketClose(socket: WebSocket): void {
    this.disconnected(socket)
  }

  override webSocketError(socket: WebSocket): void {
    this.disconnected(socket)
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
    const row = this.rows().find((candidate) => candidate.id === runnerId)
    const name = row?.name ?? "This bot's runner"

    if (this.ctx.getWebSockets(runnerId).length === 0) {
      return Promise.reject(new Error(`${name} is offline. Start it with: bun run runner`))
    }

    // An old runner would take the turn and drop its unnumbered events: say so instead.
    if (row && this.outdated(row)) return Promise.reject(new Error(updateHint(name, row.version)))

    // An older runner would ignore the project and work in the bot's folder instead.
    if (turn.project && !this.capable(runnerId, "projects")) {
      return Promise.reject(new Error(tooOld(name, "work in projects")))
    }

    if (turn.project?.worktree && !this.capable(runnerId, "worktrees")) {
      return Promise.reject(new Error(tooOld(name, "make worktrees")))
    }

    const turnId = crypto.randomUUID()

    this.stopKeys.set(stopKey, turnId)

    return new Promise<AcpTurnResult>((resolve, reject) => {
      this.turns.set(turnId, {
        runnerId,
        turn,
        bridge,
        resolve,
        reject,
        seq: 0,
        acked: 0,
        answers: new Map(),
        cancelled: false,
        silence: setTimeout(() => this.expire(turnId), TURN_SILENCE_MS),
        offline: null,
      })
      this.send(runnerId, { type: "turn.start", turnId, turn })
    })
  }

  /** Stops a turn started with this `stopKey`: the runner cancels its prompt. */
  stopTurn(stopKey: string): void {
    const turnId = this.stopKeys.get(stopKey)
    const turn = isUndefined(turnId) ? undefined : this.turns.get(turnId)

    if (isUndefined(turnId) || !turn) return

    turn.cancelled = true
    this.send(turn.runnerId, { type: "turn.cancel", turnId })
  }

  /**
   * Sends a message into a turn started with this `stopKey`, on a runner that can steer. A runner
   * that cannot, or does not answer in time, gets `unsupported` or `failed`: the bot then stops
   * the turn and runs the message next.
   */
  steerTurn(stopKey: string, text: string): Promise<SteerOutcome> {
    const turnId = this.stopKeys.get(stopKey)
    const turn = isUndefined(turnId) ? undefined : this.turns.get(turnId)

    if (isUndefined(turnId) || !turn || turn.cancelled) return Promise.resolve("idle")

    if (!this.capable(turn.runnerId, "steer")) return Promise.resolve("unsupported")

    const steerId = crypto.randomUUID()

    return new Promise<SteerOutcome>((resolve) => {
      this.steerRequests.set(steerId, resolve)
      this.send(turn.runnerId, { type: "turn.steer", turnId, steerId, text })
      setTimeout(() => {
        if (this.steerRequests.delete(steerId)) resolve("failed")
      }, STEER_ANSWER_MS)
    })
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

  /**
   * Puts a bot's folder on a runner back to a checkpoint (DO RPC from the bot's BotAgent, which
   * refuses while a turn runs). Rejects when the runner is offline, too old, or cannot do it.
   */
  restoreFiles(input: RunnerRestoreInput): Promise<RestoreResult> {
    const { runnerId, folder, ref, project } = RunnerRestoreInput.parse(input)
    const row = this.rows().find((candidate) => candidate.id === runnerId)
    const name = row?.name ?? "This bot's runner"

    if (this.ctx.getWebSockets(runnerId).length === 0) {
      return Promise.reject(new Error(`${name} is offline. Start it with: bun run runner`))
    }

    if (!this.capable(runnerId, "restore")) {
      return Promise.reject(new Error(tooOld(name, "revert files")))
    }

    if (project && !this.capable(runnerId, "projects")) {
      return Promise.reject(new Error(tooOld(name, "revert files in projects")))
    }

    const requestId = crypto.randomUUID()

    const message: Extract<ToRunner, { type: "files.restore" }> = {
      type: "files.restore",
      requestId,
      folder,
      ref,
    }

    if (project) message.project = project

    return new Promise<RestoreResult>((resolve, reject) => {
      this.restoreRequests.set(requestId, { resolve, reject })
      this.send(runnerId, message)
      setTimeout(() => {
        if (this.restoreRequests.delete(requestId)) reject(new Error("The runner did not answer"))
      }, RESTORE_ANSWER_MS)
    })
  }

  /** An online desktop app that can check views before they are shown, if any. */
  private previewer(): string | null {
    return (
      this.listRunners().find((runner) => runner.online && this.capable(runner.id, "preview"))
        ?.id ?? null
    )
  }

  /** Whether a desktop app is online to check views (`html_preview` is offered only then). */
  canPreview(): boolean {
    return !isNull(this.previewer())
  }

  /**
   * Loads a bot's view in a hidden window of the user's desktop app and returns how it laid out
   * and what it logged. Rejects when no desktop app is online or it does not answer in time.
   */
  previewView(input: PreviewViewInput): Promise<ViewPreview> {
    const { html, appearance } = PreviewViewInput.parse(input)
    const runnerId = this.previewer()

    if (isNull(runnerId)) return Promise.reject(new Error("No desktop app is open to check views"))

    const requestId = crypto.randomUUID()

    return new Promise<ViewPreview>((resolve, reject) => {
      this.previewRequests.set(requestId, { resolve, reject })
      this.send(runnerId, { type: "view.preview", requestId, html, appearance })
      setTimeout(() => {
        if (this.previewRequests.delete(requestId)) {
          reject(new Error("The desktop app did not finish checking the view in time"))
        }
      }, PREVIEW_ANSWER_MS)
    })
  }

  /**
   * A folder on a runner and its child folders (DO RPC from the UserHub), for adding a project:
   * the home folder when no path is given. The runner refuses anything outside the home.
   */
  async listDirs(input: ListDirsInput): Promise<DirListing> {
    const { runnerId, path } = ListDirsInput.parse(input)

    const answer = await this.request(runnerId, "projects", "browse its folders", (requestId) => ({
      type: "dirs.list",
      requestId,
      path,
    }))

    if (answer.type !== "dirs.listed" || !answer.listing) {
      throw new Error(answer.error ?? "The runner could not list that folder")
    }

    return answer.listing
  }

  /**
   * Removes a worktree chat's worktree on its runner (DO RPC from the chat's BotAgent), and its
   * branch when asked and git calls it merged. The runner refuses while a turn works in it.
   */
  async removeWorktree(input: RunnerWorktreeRemoveInput): Promise<WorktreeRemoval> {
    const { runnerId, project, deleteBranch } = RunnerWorktreeRemoveInput.parse(input)

    const answer = await this.request(
      runnerId,
      "worktrees",
      "remove worktrees",
      (requestId) => ({ type: "worktree.remove", requestId, project, deleteBranch }),
      RESTORE_ANSWER_MS,
    )

    if (answer.type !== "worktree.removed" || !answer.removed) {
      throw new Error(answer.error ?? "The runner could not remove the worktree")
    }

    return answer.removed
  }

  /**
   * Runs one git action the user clicked in a project chat's folder on its runner (DO RPC from the
   * chat's BotAgent): status, commit, push or a pull request.
   */
  async runGit(input: RunnerGitInput): Promise<GitResult> {
    const { runnerId, project, action } = RunnerGitInput.parse(input)

    const answer = await this.request(
      runnerId,
      "git",
      "run git actions",
      (requestId) => ({ type: "git.run", requestId, project, action }),
      GIT_ANSWER_MS,
    )

    if (answer.type !== "git.result" || !answer.result) {
      throw new Error(answer.error ?? "The runner could not run that git action")
    }

    return answer.result
  }

  /** An online runner that can run `engineId`, if any (an outdated one still lists models). */
  onlineRunnerFor(engineId: RunnerEngine): string | null {
    return (
      this.listRunners().find((runner) => runner.online && runner.engines.includes(engineId))?.id ??
      null
    )
  }

  // ── Helpers ───────────────────────────────────────────────────────────

  /**
   * Sends a runner one request and waits for its answer. Rejects when the runner is offline, lacks
   * `capability` (named in `doing` for the update hint), or does not answer in `ms`.
   */
  private request(
    runnerId: string,
    capability: RunnerCapability,
    doing: string,
    message: (requestId: string) => ToRunner,
    ms = LIST_ANSWER_MS,
  ): Promise<RunnerAnswer> {
    const row = this.rows().find((candidate) => candidate.id === runnerId)
    const name = row?.name ?? "This runner"

    if (!row) return Promise.reject(new Error("That runner was removed"))

    if (this.ctx.getWebSockets(runnerId).length === 0) {
      return Promise.reject(new Error(`${name} is offline. Start it with: bun run runner`))
    }

    if (!this.capable(runnerId, capability)) return Promise.reject(new Error(tooOld(name, doing)))

    const requestId = crypto.randomUUID()

    return new Promise<RunnerAnswer>((resolve, reject) => {
      this.requests.set(requestId, { resolve, reject })
      this.send(runnerId, message(requestId))
      setTimeout(() => {
        if (this.requests.delete(requestId)) reject(new Error(`${name} did not answer`))
      }, ms)
    })
  }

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

  /** Whether a runner speaks too old a protocol to be given turns. */
  private outdated(row: RunnerRow): boolean {
    // Never connected yet: nothing known, so nothing to complain about.
    if (isNull(row.version)) return false

    return row.protocol < MIN_RUNNER_PROTOCOL
  }

  /** Whether a runner's turns can outlive its socket (it replays them on reconnect). */
  private resumable(runnerId: string): boolean {
    return this.capable(runnerId, "resume")
  }

  /** Whether a runner said in its `hello` that it can do `capability`. */
  private capable(runnerId: string, capability: string): boolean {
    const row = this.rows().find((candidate) => candidate.id === runnerId)

    const capabilities = z
      .array(z.string())
      .catch([])
      .parse(JSON.parse(row?.capabilities ?? "[]"))

    return capabilities.includes(capability)
  }

  /**
   * A runner's `hello`: records what it is, then re-attaches the turns it still holds. The
   * `welcome` tells it which to replay (after the hub's last `seq`) and which to drop; open asks
   * already answered and stops already asked for are sent again, since they may have been lost.
   */
  private hello(runnerId: string, message: Extract<FromRunner, { type: "hello" }>): void {
    this.ctx.storage.sql.exec(
      "UPDATE runners SET engines = ?, version = ?, protocol = ?, capabilities = ? WHERE id = ?",
      JSON.stringify(message.engines),
      message.version,
      message.protocol,
      JSON.stringify(message.capabilities),
      runnerId,
    )

    // An old runner gets no welcome (it would not understand it) and no turns; runTurn says why.
    if (message.protocol < MIN_RUNNER_PROTOCOL) return

    const held = new Map(message.turns.map((live) => [live.turnId, live]))
    const resume: { turnId: string; seq: number }[] = []
    const drop: string[] = []

    for (const live of message.turns) {
      const turn = this.turns.get(live.turnId)

      if (turn?.runnerId === runnerId) resume.push({ turnId: live.turnId, seq: turn.seq })
      else drop.push(live.turnId)
    }

    this.send(runnerId, { type: "welcome", resume, drop })

    for (const [turnId, turn] of this.turns) {
      if (turn.runnerId !== runnerId) continue

      const live = held.get(turnId)

      if (live) {
        this.reattach(turnId, turn, live.asks)
        continue
      }

      // It never reached the runner (lost with the old socket): send it again.
      if (turn.seq === 0) {
        this.reattach(turnId, turn, [])
        this.send(runnerId, { type: "turn.start", turnId, turn: turn.turn })
        continue
      }

      this.finish(turnId)?.reject(
        new Error("The runner restarted during the turn, so the turn stopped. Send it again."),
      )
    }
  }

  /** Puts a turn back on its runner's new socket and resends what may have been lost. */
  private reattach(turnId: string, turn: PendingTurn, openAsks: string[]): void {
    if (turn.offline) clearTimeout(turn.offline)

    turn.offline = null
    this.keepAlive(turnId)

    for (const askId of openAsks) {
      const allow = turn.answers.get(askId)

      if (!isUndefined(allow)) this.send(turn.runnerId, { type: "permission.result", askId, allow })
    }

    if (turn.cancelled) this.send(turn.runnerId, { type: "turn.cancel", turnId })
  }

  /** A runner's socket closed. Its turns wait for it to come back, or fail at once if they cannot. */
  private disconnected(socket: WebSocket): void {
    const [runnerId = ""] = this.ctx.getTags(socket)

    // A reconnect closes the old socket after the new one is in: nothing was lost then.
    const replaced = this.ctx.getWebSockets(runnerId).some((other) => other !== socket)

    if (replaced) return

    const resumable = this.resumable(runnerId)

    for (const [turnId, turn] of this.turns) {
      if (turn.runnerId !== runnerId) continue

      if (!resumable) {
        this.finish(turnId)?.reject(new Error("The runner disconnected during the turn"))
        continue
      }

      if (turn.offline) continue

      turn.offline = setTimeout(() => {
        this.finish(turnId)?.reject(
          new Error("The runner went offline during the turn and did not come back"),
        )
      }, OFFLINE_GRACE_MS)
    }
  }

  /**
   * Takes one numbered turn message: a replay already seen is skipped, a gap (messages lost while
   * offline) fails the turn, and every so often the runner hears what the hub has.
   */
  private take(runnerId: string, message: RunnerTurnMessage): PendingTurn | null {
    const turn = this.turns.get(message.turnId)
    const terminal = message.type === "turn.done" || message.type === "turn.failed"

    if (!turn) {
      // A turn the hub already ended: once the runner's side ends too, let it free the turn.
      if (terminal)
        this.send(runnerId, { type: "turn.ack", turnId: message.turnId, seq: message.seq })

      return null
    }

    if (message.seq <= turn.seq) return null

    if (message.seq > turn.seq + 1) {
      this.send(turn.runnerId, { type: "turn.cancel", turnId: message.turnId })
      this.finish(message.turnId)?.reject(
        new Error("The runner lost part of this turn while it was offline. Send it again."),
      )

      return null
    }

    turn.seq = message.seq
    this.keepAlive(message.turnId)

    const due = terminal || turn.seq - turn.acked >= ACK_EVERY

    if (due) {
      turn.acked = turn.seq
      this.send(turn.runnerId, { type: "turn.ack", turnId: message.turnId, seq: turn.seq })
    }

    return turn
  }

  private keepAlive(turnId: string): void {
    const turn = this.turns.get(turnId)

    if (!turn) return

    clearTimeout(turn.silence)
    turn.silence = setTimeout(() => this.expire(turnId), TURN_SILENCE_MS)
  }

  private expire(turnId: string): void {
    const turn = this.finish(turnId)

    if (!turn) return

    // In case it is still working on it: nobody is waiting any more.
    this.send(turn.runnerId, { type: "turn.cancel", turnId })
    turn.reject(new Error("The runner stopped answering"))
  }

  private finish(turnId: string): PendingTurn | null {
    const turn = this.turns.get(turnId)

    if (!turn) return null

    clearTimeout(turn.silence)

    if (turn.offline) clearTimeout(turn.offline)

    this.turns.delete(turnId)

    for (const [key, id] of this.stopKeys) if (id === turnId) this.stopKeys.delete(key)

    return turn
  }
}
