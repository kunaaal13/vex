import { execFile } from "node:child_process"
import { existsSync, mkdirSync } from "node:fs"
import { join } from "node:path"
import { promisify } from "node:util"

import type { ViewAppearance, ViewPreview } from "@vex/core/attachments/html-view-schema"
import type { PermissionAsk } from "@vex/core/engines/acp-events"
import {
  RUNNER_OFFLINE_GRACE_MS,
  RUNNER_PROTOCOL,
  RunnerCapability,
  RunnerEngine,
  type RunnerProject,
  type RunnerTurn,
  type ToRunner,
} from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import {
  type AcpBridge,
  listAcpModels,
  runAcpTurn,
  turnLaunchEnv,
  TurnSteer,
} from "@vex/engines/acp-client"
import {
  beginCheckpoint,
  type Checkpoint,
  type CheckpointPlace,
  finishCheckpoint,
  restoreCheckpoint,
} from "@vex/engines/checkpoints"

import type { RunnerConfig } from "./config"
import { RunnerConnection } from "./delivery/connection"
import { fileDeliveryLog } from "./delivery/deliveries"
import { TurnLog, type UnnumberedTurnMessage } from "./delivery/turn-log"
import { consoleLog, type RunnerLog } from "./log"
import { runObsidianAction } from "./obsidian"
import {
  type AdapterLauncher,
  type RunningAdapter,
  spawnAdapter,
  stopAllAdapters,
  stopLeftoverAdapters,
} from "./processes/adapter"
import { runGitAction } from "./projects/git-actions"
import { excludeVexFolder, listDirs, projectFolder } from "./projects/project"
import { ensureWorktree, removeWorktree, worktreeFolder } from "./projects/worktree"
import { writeAttachments, writeSkills } from "./workspace"

const execFileAsync = promisify(execFile)

/** Runs `git …` for checkpoints: stdout, or a rejection on a non-zero exit. Patches can be large. */
async function runGit(argv: string[]): Promise<string> {
  const [command = "git", ...args] = argv
  const { stdout } = await execFileAsync(command, args, {
    maxBuffer: 64 * 1024 * 1024,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
  })

  return stdout
}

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

/** A turn this runner is running, or has ended but not yet heard the hub acknowledge. */
interface LiveTurn {
  /** What the turn is, for the app's quit question: its opening line and when it started. */
  summary: RunnerTurnSummary
  /** The folder it works in (absolute): the bot's, or a project's; null until it is checked. */
  cwd: string | null
  log: TurnLog
  stop: AbortController
  hardStop: (reason?: Error) => void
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

        for (const turnId of message.drop) drop(turnId)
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
  function drop(turnId: string): void {
    const turn = turns.get(turnId)

    if (!turn || turn.dropped) return

    turn.dropped = true
    turn.hardStop()

    if (!turn.running) turns.delete(turnId)

    report()
  }

  function stopOfflineTurns(): void {
    for (const turn of turns.values()) if (turn.running) turn.hardStop()
  }

  function dropAll(): void {
    for (const turnId of turns.keys()) drop(turnId)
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
        trackRequest(listModels(message.requestId, message.engineId))
        break
      }

      case "files.restore": {
        trackRequest(restoreFiles(message))
        break
      }

      case "dirs.list": {
        trackRequest(answerDirs(message.requestId, message.path))
        break
      }

      case "view.preview": {
        trackRequest(previewView(message.requestId, message.html, message.appearance))
        break
      }

      case "guard.review": {
        trackRequest(reviewGuard(message.requestId, message.prompt))
        break
      }

      case "worktree.remove": {
        trackRequest(answerWorktreeRemove(message))
        break
      }

      case "git.run": {
        trackRequest(answerGit(message))
        break
      }

      case "obsidian.call": {
        trackRequest(answerObsidian(message))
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

  /** Scores one formatted prompt with the local `auto-200m-2` model, failing closed on error. */
  async function reviewGuard(requestId: string, prompt: string): Promise<void> {
    if (!options.guard) {
      connection.send({
        type: "guard.reviewed",
        requestId,
        error: "This runner cannot run auto-200m-2",
      })

      return
    }

    try {
      const verdict = await options.guard(prompt)

      connection.send({ type: "guard.reviewed", requestId, pDeny: verdict.pDeny })
    } catch (cause) {
      const error = errorMessage(cause, "Local auto-200m-2 guard failed").slice(0, 500)

      connection.send({ type: "guard.reviewed", requestId, error })
    }
  }

  /** Checks a bot's view with the app's previewer and answers with what it saw, or why it could not. */
  async function previewView(
    requestId: string,
    html: string,
    appearance: ViewAppearance,
  ): Promise<void> {
    if (!options.preview) {
      connection.send({ type: "view.previewed", requestId, error: "This runner cannot preview" })

      return
    }

    try {
      const preview = await options.preview(html, appearance)

      connection.send({ type: "view.previewed", requestId, preview })
    } catch (cause) {
      const error = errorMessage(cause, "The preview failed").slice(0, 500)

      connection.send({ type: "view.previewed", requestId, error })
    }
  }

  /** Steers a running turn and answers with how it went; an unknown or ended turn is `idle`. */
  async function steer(turnId: string, steerId: string, text: string): Promise<void> {
    const outcome = (await turns.get(turnId)?.steering.steer(text)) ?? "idle"

    connection.send({ type: "turn.steered", steerId, outcome })
  }

  /**
   * Where a turn works: a worktree chat's worktree in its checked project folder, the project
   * folder itself, else the bot's folder under the root.
   */
  function workFolder(folder: string, project: RunnerProject | undefined): string {
    if (!project) return join(root, folder)

    const projectDir = projectFolder(project.path)

    return project.worktree ? worktreeFolder(projectDir, project.worktree.slug) : projectDir
  }

  /**
   * Where a folder's checkpoints live: under the root, never inside the folder (a project's
   * repository is the user's own). A bot folder has one shadow repository; a project has one per
   * bot (and per worktree), holding each chat's refs, so a branch of a chat still finds the refs it
   * copied.
   */
  function placeOf(folder: string, cwd: string, project: RunnerProject | undefined) {
    if (!project) return { gitDir: join(root, ".checkpoints", `${folder}.git`), workTree: cwd }

    const name = project.worktree ? `${folder}-${project.worktree.slug}` : folder

    return {
      gitDir: join(root, ".checkpoints", "projects", String(project.id), `${name}.git`),
      workTree: cwd,
    } satisfies CheckpointPlace
  }

  /**
   * Runs a git action the user clicked, in the chat's folder only (its worktree, or the project
   * folder), and answers. Anything but a status waits until no turn works there.
   */
  async function answerGit(message: Extract<ToRunner, { type: "git.run" }>): Promise<void> {
    const { requestId, project, action } = message

    try {
      const cwd = workFolder("", project)

      if (!existsSync(cwd)) {
        throw new Error("This chat's worktree is not there yet. Send a message to make it.")
      }

      const busy = [...turns.values()].some((turn) => turn.running && turn.cwd === cwd)

      if (busy && action.kind !== "status") {
        throw new Error("Wait for the bot's reply to finish, then try again.")
      }

      const result = await runGitAction(runGit, cwd, action)

      if (action.kind !== "status") log.info(`git ${action.kind} in ${cwd}`)

      connection.send({ type: "git.result", requestId, result })
    } catch (cause) {
      connection.send({
        type: "git.result",
        requestId,
        error: errorMessage(cause, "The git action failed"),
      })
    }
  }

  /** Runs one scoped vault action and answers with its bounded text, or a short refusal. */
  async function answerObsidian(
    message: Extract<ToRunner, { type: "obsidian.call" }>,
  ): Promise<void> {
    const { requestId, path, action } = message

    try {
      const output = await runObsidianAction(path, action)

      connection.send({ type: "obsidian.result", requestId, output })
    } catch (cause) {
      connection.send({
        type: "obsidian.result",
        requestId,
        error: errorMessage(cause, "The Obsidian action failed").slice(0, 500),
      })
    }
  }

  /** Removes an archived chat's worktree (and its merged branch) and answers. */
  async function answerWorktreeRemove(
    message: Extract<ToRunner, { type: "worktree.remove" }>,
  ): Promise<void> {
    const { requestId, project, deleteBranch } = message

    try {
      if (!project.worktree) throw new Error("This chat has no worktree")

      const projectDir = projectFolder(project.path)
      const dir = worktreeFolder(projectDir, project.worktree.slug)
      const busy = [...turns.values()].some((turn) => turn.running && turn.cwd === dir)

      if (busy) throw new Error("A turn is still running in this worktree")

      const removed = await removeWorktree(
        runGit,
        projectDir,
        project.worktree,
        deleteBranch ? "if-merged" : "keep",
      )

      log.info(`Removed the worktree ${dir}`)
      connection.send({ type: "worktree.removed", requestId, removed })
    } catch (cause) {
      connection.send({
        type: "worktree.removed",
        requestId,
        error: errorMessage(cause, "Could not remove the worktree"),
      })
    }
  }

  /** Puts a bot's or project's folder back to a checkpoint; refused while a turn works in it. */
  async function restoreFiles(message: Extract<ToRunner, { type: "files.restore" }>) {
    const { requestId, folder, ref, project } = message

    try {
      const cwd = workFolder(folder, project)
      const busy = [...turns.values()].some((turn) => turn.running && turn.cwd === cwd)

      if (busy) throw new Error("A turn is still running in this folder")

      const result = await restoreCheckpoint(runGit, placeOf(folder, cwd, project), ref)

      log.info(`Restored ${cwd} to ${ref}`)
      connection.send({ type: "files.restored", requestId, result })
    } catch (cause) {
      connection.send({
        type: "files.restored",
        requestId,
        error: errorMessage(cause, "Could not restore the files"),
      })
    }
  }

  /** Answers `dirs.list` for the add-project dialog. */
  async function answerDirs(requestId: string, path: string | null): Promise<void> {
    try {
      connection.send({ type: "dirs.listed", requestId, listing: await listDirs(runGit, path) })
    } catch (cause) {
      connection.send({
        type: "dirs.listed",
        requestId,
        error: errorMessage(cause, "Could not list that folder"),
      })
    }
  }

  async function runTurn(turnId: string, turn: RunnerTurn, expiresAt?: number): Promise<void> {
    let adapter: RunningAdapter | null = null
    const stop = new AbortController()
    const hardStop = (reason?: Error) => {
      stop.abort(reason)
      adapter?.terminate()

      for (const answer of live.asks.values()) answer(false)
    }
    const live: LiveTurn = {
      summary: { turnId, text: summaryText(turn.text), startedAt: Date.now() },
      cwd: null,
      log: new TurnLog(turnId),
      stop,
      hardStop,
      dropped: false,
      asks: new Map(),
      running: true,
      steering: new TurnSteer(),
    }

    turns.set(turnId, live)
    report()

    const expire = () => hardStop(new Error("The InstaBox task lease expired."))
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
      const closing = adapter?.stop()

      if (expiresAt !== undefined) await closing
    }

    try {
      checkTurn()

      if (expiresAt !== undefined && !adaptersClean) {
        throw new Error(
          "The runner could not verify its previous adapter stopped. Restart the computer and try again.",
        )
      }

      const cwd = workFolder(turn.folder, turn.project)

      live.cwd = cwd
      log.info(`Turn ${turnId.slice(0, 8)}: ${turn.engineId} in ${cwd}`)
      place = placeOf(turn.folder, cwd, turn.project)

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

      checkpoint = turn.chat ? await beginCheckpoint(runGit, place, turn.chat, turn.chatTurn) : null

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

  async function listModels(requestId: string, engine: RunnerEngine): Promise<void> {
    let adapter: RunningAdapter | null = null

    try {
      adapter = startAdapter(engine, root)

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
      void adapter?.stop()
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
