import { mkdirSync } from "node:fs"
import { join } from "node:path"

import type { ViewAppearance, ViewPreview } from "@vex/core/attachments/html-view-schema"
import type { PermissionAsk } from "@vex/core/engines/acp-events"
import {
  RUNNER_OFFLINE_GRACE_MS,
  RUNNER_PROTOCOL,
  RunnerCapability,
  RunnerEngine,
  type RunnerTurn,
  type ToRunner,
} from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import { type AcpBridge, runAcpTurn, turnLaunchEnv, TurnSteer } from "@vex/engines/acp-client"
import {
  beginCheckpoint,
  type Checkpoint,
  type CheckpointPlace,
  type Exec,
  finishCheckpoint,
} from "@vex/engines/checkpoints"

import type { RunnerConfig } from "./config"
import { RunnerConnection } from "./delivery/connection"
import { fileDeliveryLog } from "./delivery/deliveries"
import { TurnLog, type UnnumberedTurnMessage } from "./delivery/turn-log"
import { consoleLog, type RunnerLog } from "./log"
import {
  type AdapterLauncher,
  type RunningAdapter,
  spawnAdapter,
  stopAllAdapters,
  stopLeftoverAdapters,
} from "./processes/adapter"
import { runCommand } from "./processes/run-command"
import { FolderLeases, type FolderLease } from "./projects/folder-lease"
import { excludeVexFolder, projectFolder } from "./projects/project"
import { ensureWorktree } from "./projects/worktree"
import { requestHandlers } from "./requests"
import { checkpointPlace, workFolder } from "./work-folders"
import { writeAttachments, writeSkills } from "./workspace"

/** Runs `git …` for checkpoints, projects and worktrees; a patch stops at its byte limit. */
const runGit: Exec = runCommand

/**
 * How long an ended turn's last messages wait for the hub's ack before they are dropped anyway
 * (the hub may have given up on the turn while this runner was offline).
 */
const ENDED_TURN_TTL_MS = 15 * 60_000

/**
 * How long a runner that just uninstalled its service waits for the hub to revoke its pairing
 * before it stops on its own: a lost revocation (the hub's socket close) must not leave the
 * service running forever.
 */
const UNINSTALL_REVOKE_MS = 5_000

/** Why new work is refused once the service has been uninstalled. */
const UNINSTALLING = "This runner is being uninstalled and cannot start new work."

/**
 * How a turn is ended from outside: `graceful` aborts it and stops its adapter the gentle way
 * (stdin, SIGTERM, then SIGKILL), so a CLI writing rotated credentials gets to finish; `hard`
 * kills the adapter's process group at once, kept for an expired lease.
 */
type TurnEnd = "graceful" | "hard"

/** A turn this runner is running, or has ended but not yet heard the hub acknowledge. */
interface LiveTurn {
  /** What the turn is, for the app's quit question: its opening line and when it started. */
  summary: RunnerTurnSummary
  log: TurnLog
  stop: AbortController
  /** Ends the turn from outside, denying its waiting asks. */
  end: (how: TurnEnd, reason?: Error) => void
  dropped: boolean
  /** Permission asks waiting for Vex's answer (an approval card), by ask id. */
  asks: Map<string, (allow: boolean) => void>
  /** Whether the CLI is still working on it (false once it ended, while it waits for the ack). */
  running: boolean
  /** Sends a message into the running turn (`turn.steer`). */
  steering: TurnSteer
}

/** A turn's message on one line and clipped, to name the turn in a list. */
function summaryText(text: string): string {
  const line = text.replaceAll(/\s+/g, " ").trim()

  return line.length > 120 ? `${line.slice(0, 119).trimEnd()}…` : line
}

/** A turn the CLIs are working on, as the app names it when asking about quitting. */
export interface RunnerTurnSummary {
  /** The turn's id in its chat, so the app can keep a row's identity across updates. */
  turnId: string
  /** The turn's message on one line, clipped; empty when it was started without one. */
  text: string
  /** When the runner admitted the turn, in epoch milliseconds. */
  startedAt: number
}

/** What a running runner reports to the program around it. */
export interface RunnerStatus {
  /** Whether the hub has welcomed the current socket. */
  online: boolean
  /** Turns the CLIs are working on now. */
  activeTurns: number
  /** Those turns, so the app can say what quitting would interrupt. */
  turns: readonly RunnerTurnSummary[]
}

/** What `startRunner` needs: the pairing, where bots work, and how to start adapters. */
export interface RunnerOptions {
  config: RunnerConfig
  /** The folder bots work in; each gets `<root>/bot-<id>`. */
  root: string
  /** This runner's version, shown in Settings → Computers. */
  version: string
  launch: AdapterLauncher
  log?: RunnerLog
  /** Called whenever `status()` changes. */
  onStatus?: (status: RunnerStatus) => void
  /** The runner was removed in Settings; it has stopped and its pairing no longer works. */
  onRemoved?: () => void
  /**
   * Loads a bot's HTML view in a hidden window and reports how it laid out and what it logged.
   * Only the desktop app has one; without it the runner does not offer `preview`.
   */
  preview?: (html: string, appearance: ViewAppearance) => Promise<ViewPreview>
  /**
   * Local `ProCreations/auto-200m-2` classifier for evaluating proposed tool calls before
   * execution; without it the runner does not advertise the `guard` capability.
   */
  guard?: (prompt: string) => Promise<{ pDeny: number }>
  /**
   * Uninstalls this runner's standalone service, supplied only by our Linux CLI user service.
   * Synchronous: the `service.uninstalled` reply waits for it to finish. Without it the runner
   * does not offer the `uninstall-service` capability.
   */
  uninstallService?: () => void
}

/** A started runner. */
export interface RunnerHandle {
  status: () => RunnerStatus
  /** Disconnects, ends every CLI this runner started, and resolves once they are gone. */
  stop: () => Promise<void>
  /** Stops only when all requests and turn deliveries have settled. */
  stopWhenIdle: () => Promise<void> | null
}

/**
 * Runs the runner: one kept-alive connection to Vex, and the turns it hands over. A turn keeps
 * running while the connection is down; its messages wait in its {@link TurnLog} and are replayed
 * once the hub welcomes the next connection.
 */
export function startRunner(options: RunnerOptions): RunnerHandle {
  const { config, root, launch } = options
  const log = options.log ?? consoleLog
  const turns = new Map<string, LiveTurn>()
  // Turns share a folder; a restore, git action or worktree removal holds it alone.
  const folders = new FolderLeases()

  // Which turns' prompts went to a CLI, across restarts: a turn handed over again is checked first.
  const deliveries = fileDeliveryLog(join(root, ".deliveries.json"))

  const adapterState = join(root, ".active-adapters")
  let adaptersClean = false
  let online = false

  let pendingRequests = 0
  let serviceRemoved = false
  let revokeTimer: ReturnType<typeof setTimeout> | undefined
  let removedNotified = false

  mkdirSync(root, { recursive: true })

  const status = (): RunnerStatus => {
    const running: RunnerTurnSummary[] = []

    for (const turn of turns.values()) {
      if (turn.running) running.push(turn.summary)
    }

    return { online, activeTurns: running.length, turns: running }
  }

  const report = () => options.onStatus?.(status())
  let offline: ReturnType<typeof setTimeout> | undefined

  const connection = new RunnerConnection(
    config,
    {
      hello: () => ({
        type: "hello",
        name: config.name,
        engines: RunnerEngine.options.filter((engine) => launch(engine)),
        version: options.version,
        protocol: RUNNER_PROTOCOL,
        capabilities: RunnerCapability.options.filter((capability) => {
          if (capability === "preview") return Boolean(options.preview)

          if (capability === "guard") return Boolean(options.guard)

          if (capability === "uninstall-service") return Boolean(options.uninstallService)

          if (capability === "turn-cleanup") return adaptersClean

          return true
        }),
        turns: [...turns.values()]
          .filter((turn) => !turn.dropped)
          .map((turn) => ({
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

        for (const turnId of message.drop) drop(turnId, "graceful")
      },
      message: (message) => onMessage(message),
      removed: () => {
        log.error("This runner was removed in Vex. Pair it again to use it.")
        finalizeRemoved()
      },
      disabled: dropAll,
      attached: (attached) => {
        online = attached
        clearTimeout(offline)
        offline = attached
          ? undefined
          : setTimeout(stopOfflineTurns, RUNNER_OFFLINE_GRACE_MS).unref()
        report()
      },
    },
    log,
  )

  const requests = requestHandlers({
    root,
    folders,
    log,
    exec: runGit,
    send: (message) => connection.send(message),
    startAdapter: (engine, cwd) => startAdapter(engine, cwd),
    preview: options.preview,
    guard: options.guard,
  })

  /** Numbers a turn message, keeps it for replay, and sends it now if the hub is listening. */
  function emit(turnId: string, message: UnnumberedTurnMessage): void {
    const turn = turns.get(turnId)

    if (!turn || turn.dropped) return

    const numbered = turn.log.append(message)

    if (connection.attached) connection.send(numbered)
  }

  /** Forgets a turn whose last message the hub has. */
  function settleIfDone(turnId: string): void {
    if (turns.get(turnId)?.log.settled) turns.delete(turnId)
  }

  /** Stops and forgets a turn the hub gave up on. */
  function drop(turnId: string, how: TurnEnd): void {
    const turn = turns.get(turnId)

    if (!turn || turn.dropped) return

    turn.dropped = true
    turn.end(how)

    if (!turn.running) turns.delete(turnId)

    report()
  }

  /** Ends the turns of a runner that stayed offline past the hub's grace. */
  function stopOfflineTurns(): void {
    for (const turn of turns.values()) if (turn.running) turn.end("graceful")
  }

  /** Ends every turn of a disabled account; disablement cancels them, it does not kill. */
  function dropAll(): void {
    for (const turnId of turns.keys()) drop(turnId, "graceful")
  }

  function onMessage(message: Exclude<ToRunner, { type: "welcome" | "pong" }>): void {
    if (serviceRemoved && message.type !== "service.uninstall") {
      if (message.type === "turn.start") {
        connection.send({
          type: "turn.failed",
          turnId: message.turnId,
          seq: 1,
          error: UNINSTALLING,
        })
      }

      return
    }

    switch (message.type) {
      case "turn.start": {
        // The hub resends a start it never heard back on; once is enough.
        if (!turns.has(message.turnId))
          void runTurn(message.turnId, message.turn, message.expiresAt)

        break
      }

      case "turn.cancel": {
        turns.get(message.turnId)?.stop.abort()
        break
      }

      case "turn.steer": {
        void steer(message.turnId, message.steerId, message.text)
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
        trackRequest(requests["models.list"](message))
        break
      }

      case "files.restore": {
        trackRequest(requests["files.restore"](message))
        break
      }

      case "dirs.list": {
        trackRequest(requests["dirs.list"](message))
        break
      }

      case "view.preview": {
        trackRequest(requests["view.preview"](message))
        break
      }

      case "guard.review": {
        trackRequest(requests["guard.review"](message))
        break
      }

      case "worktree.remove": {
        trackRequest(requests["worktree.remove"](message))
        break
      }

      case "git.run": {
        trackRequest(requests["git.run"](message))
        break
      }

      case "obsidian.call": {
        trackRequest(requests["obsidian.call"](message))
        break
      }

      case "service.uninstall": {
        answerUninstall(message)
        break
      }
    }
  }

  /** Stops for good after a removal, whether the hub's revocation arrived or our fallback fired. */
  function finalizeRemoved(): void {
    clearTimeout(revokeTimer)
    revokeTimer = undefined

    if (removedNotified) return

    removedNotified = true
    void stop().then(() => options.onRemoved?.())
  }

  function trackRequest(work: Promise<void>): void {
    pendingRequests++

    void work.finally(() => pendingRequests--)
  }

  function answerUninstall(message: Extract<ToRunner, { type: "service.uninstall" }>): void {
    const { requestId } = message

    if (serviceRemoved) {
      connection.send({ type: "service.uninstalled", requestId })

      return
    }

    if (!options.uninstallService) {
      connection.send({
        type: "service.uninstalled",
        requestId,
        error: "This runner cannot uninstall a service",
      })

      return
    }

    if (!connection.attached) {
      connection.send({ type: "service.uninstalled", requestId, error: "This runner is offline" })

      return
    }

    if (turns.size > 0 || pendingRequests > 0) {
      connection.send({
        type: "service.uninstalled",
        requestId,
        error: "Wait for the current work to finish before uninstalling",
      })

      return
    }

    if (!adaptersClean) {
      connection.send({
        type: "service.uninstalled",
        requestId,
        error:
          "The runner could not verify its previous adapter stopped. Restart the computer and try again.",
      })

      return
    }

    try {
      options.uninstallService()
    } catch (cause) {
      const error = errorMessage(cause, "Could not uninstall the service")

      connection.send({ type: "service.uninstalled", requestId, error: error.slice(0, 300) })

      return
    }

    serviceRemoved = true
    log.info("Service uninstalled; waiting for Vex to revoke this computer")
    connection.send({ type: "service.uninstalled", requestId })

    // Revocation closes the socket and reaches `removed`. If that acknowledgement is lost, stop
    // and notify on our own so the service cannot linger past a bounded wait.
    clearTimeout(revokeTimer)
    revokeTimer = setTimeout(finalizeRemoved, UNINSTALL_REVOKE_MS).unref()
  }

  /** The adapter for `engine`, started in `cwd`; throws when it is not installed. */
  function startAdapter(
    engine: RunnerEngine,
    cwd: string,
    env: Record<string, string> = {},
  ): RunningAdapter {
    const command = launch(engine)

    if (!command) throw new Error(`The ${engine} adapter is not installed next to the runner`)

    return spawnAdapter(command, cwd, log, env, adapterState)
  }

  /** Steers a running turn and answers with how it went; an unknown or ended turn is `idle`. */
  async function steer(turnId: string, steerId: string, text: string): Promise<void> {
    const outcome = (await turns.get(turnId)?.steering.steer(text)) ?? "idle"

    connection.send({ type: "turn.steered", steerId, outcome })
  }

  async function runTurn(turnId: string, turn: RunnerTurn, expiresAt?: number): Promise<void> {
    let adapter: RunningAdapter | null = null
    const controller = new AbortController()
    const end = (how: TurnEnd, reason?: Error) => {
      controller.abort(reason)

      if (how === "hard") adapter?.terminate()
      else void adapter?.stop()

      for (const answer of live.asks.values()) answer(false)
    }
    const live: LiveTurn = {
      summary: { turnId, text: summaryText(turn.text), startedAt: Date.now() },
      log: new TurnLog(turnId),
      stop: controller,
      end,
      dropped: false,
      asks: new Map(),
      running: true,
      steering: new TurnSteer(),
    }

    turns.set(turnId, live)
    report()

    const expire = () => end("hard", new Error("The InstaBox task lease expired."))
    const deadline =
      expiresAt === undefined
        ? undefined
        : setTimeout(expire, Math.max(0, expiresAt - Date.now())).unref()

    const checkTurn = () => {
      if (expiresAt !== undefined && expiresAt <= Date.now()) expire()

      live.stop.signal.throwIfAborted()
    }

    // The folder before the turn, kept outside it, so the turn's changes can be diffed.
    let place: CheckpointPlace | null = null
    let checkpoint: Checkpoint | null = null

    // What the turn changed, as an event ahead of its end; also after a failure or a stop.
    const reportChanges = async () => {
      const changes = checkpoint && place ? await finishCheckpoint(runGit, place, checkpoint) : null

      if (changes) emit(turnId, { type: "turn.event", turnId, event: changes })
    }

    const stopAdapter = async () => {
      await adapter?.stop()
    }

    let lease: FolderLease | null = null

    try {
      checkTurn()

      if (expiresAt !== undefined && !adaptersClean) {
        throw new Error(
          "The runner could not verify its previous adapter stopped. Restart the computer and try again.",
        )
      }

      const cwd = workFolder(root, turn.folder, turn.project)

      // Held until the turn ends, so no restore or git change runs under it.
      lease = folders.enterTurn(cwd)
      log.info(`Turn ${turnId.slice(0, 8)}: ${turn.engineId} in ${cwd}`)
      place = checkpointPlace(root, turn.folder, cwd, turn.project)

      // A project is the user's own folder: Vex's files stay in ignored folders, and the
      // bot's skills are not written into it (the CLI still loads the computer's own skills).
      if (turn.project?.worktree) {
        await ensureWorktree(
          runGit,
          projectFolder(turn.project.path),
          turn.project.worktree,
          (event) => emit(turnId, { type: "turn.event", turnId, event }),
          live.stop.signal,
        )
      }

      if (turn.project) await excludeVexFolder(runGit, cwd)
      else mkdirSync(cwd, { recursive: true })

      // Bounded, and given up on as soon as the turn is stopped: a hung git never holds the turn.
      checkpoint = turn.chat
        ? await beginCheckpoint(runGit, place, turn.chat, turn.chatTurn, live.stop.signal)
        : null
      checkTurn()

      if (!turn.project) writeSkills(turn.engineId, cwd, turn.skills)

      await writeAttachments(config, cwd, turn.attachments, live.stop.signal)
      checkTurn()
      adapter = startAdapter(turn.engineId, cwd, turnLaunchEnv(turn.engineId, turn.model))

      const bridge: AcpBridge = {
        event: (engineEvent) => emit(turnId, { type: "turn.event", turnId, event: engineEvent }),
        permission: (ask: PermissionAsk) =>
          new Promise<boolean>((resolve) => {
            const askId = crypto.randomUUID()

            live.asks.set(askId, resolve)
            emit(turnId, { type: "permission.ask", turnId, askId, ask })
          }),
      }

      const result = await runAcpTurn(
        adapter.io,
        { ...turn, cwd },
        bridge,
        live.stop.signal,
        live.steering,
        deliveries,
      )

      await stopAdapter()

      if (!live.dropped) await reportChanges()

      emit(turnId, { type: "turn.done", turnId, result })
    } catch (cause) {
      await stopAdapter()

      if (!live.dropped) await reportChanges()

      emit(turnId, { type: "turn.failed", turnId, error: errorMessage(cause, "The turn failed") })
    } finally {
      clearTimeout(deadline)
      lease?.release()
      // The adapter's whole process group: the CLI and anything it started.
      void adapter?.stop()
      live.running = false

      if (live.dropped) turns.delete(turnId)
      else settleIfDone(turnId)

      report()
      setTimeout(() => {
        if (turns.get(turnId) === live) turns.delete(turnId)
      }, ENDED_TURN_TTL_MS).unref()
    }
  }

  let stopping: Promise<void> | null = null

  function stop(): Promise<void> {
    stopping ??= (async () => {
      connection.stop()
      clearTimeout(offline)
      clearTimeout(revokeTimer)

      for (const turn of turns.values()) turn.stop.abort()

      await startup
      await stopAllAdapters()
      turns.clear()
      online = false
      report()
    })()

    return stopping
  }

  function stopWhenIdle(): Promise<void> | null {
    if (turns.size || pendingRequests || serviceRemoved || removedNotified || stopping) return null

    return stop()
  }

  // A new connection can only vouch for the old process groups after the sweep completes.
  const startup = (async () => {
    adaptersClean = await stopLeftoverAdapters(adapterState, log)

    if (!stopping) connection.start()
  })()

  return { status, stop, stopWhenIdle }
}
