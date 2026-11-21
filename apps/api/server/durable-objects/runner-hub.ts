import { PreviewViewInput, type ViewPreview } from "@vex/core/attachments/html-view-schema"
import type { RestoreResult } from "@vex/core/engines/events"
import { RunnerObsidianInput } from "@vex/core/plugins/obsidian"
import {
  type DirListing,
  type GitResult,
  ListDirsInput,
  type WorktreeRemoval,
} from "@vex/core/projects/schema"
import type { RunnerEngine } from "@vex/core/protocol/runner"
import {
  FromRunner,
  MIN_RUNNER_PROTOCOL,
  RUNNER_ACCOUNT_DISABLED_CLOSE,
  RUNNER_PING,
  RUNNER_PONG,
  type ManagedComputerStatus,
  RunnerGitInput,
  RunnerIdInput,
  RunnerRestoreInput,
  RunnerTurn,
  RunnerWorktreeRemoveInput,
  type RunnerSummary,
  type SteerOutcome,
  type ToRunner,
} from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import { hasKey, isString } from "@vex/core/utils/guards"
import type { AcpBridge, AcpModel } from "@vex/engines/acp-client"
import { disconnectBlockedAccount } from "@vex/server/auth/workos"
import { AccountAccess, hasPaidComputerAccess, isDisabled } from "@vex/server/usage/monthly-turns"
import { DurableObject } from "cloudflare:workers"
import { z } from "zod"

import { closeSessionSockets } from "../transport/agent-sockets"
import { InstaBoxPilot, type PilotMachine } from "./runner-hub/instabox"
import { ManagedComputer, type ManagedComputerRemoval } from "./runner-hub/managed-computer"
import { ManagedInstaBox } from "./runner-hub/managed-instabox"
import { PilotTurns, type PilotTurnResult } from "./runner-hub/pilot"
import {
  readRunnerSocketBinding,
  replaceRunnerSockets,
  RunnerRegistry,
} from "./runner-hub/registry"
import { isUninstallUnresolved, RunnerRequests } from "./runner-hub/requests"
import { RunnerTurns } from "./runner-hub/turns"

const UNINSTALL_PREFIX = "uninstall-receipt:"
const UninstallReceipt = z.object({
  runnerId: z.string().min(1),
  outcome: z.enum(["pending", "removed", "refused"]),
})
const RunnerVerification = RunnerIdInput.extend({
  secret: z.string().min(1).max(256),
  ciPoll: z.boolean(),
})

/**
 * One per user (instance name = userId): the user's paired local runners, their live WebSockets,
 * and the turns relayed to them. Reached over DO RPC from the user's UserHub and BotAgents; the
 * runners themselves come in through `/runner/...` in the Worker entry.
 */
export class RunnerHub extends DurableObject<Env> {
  private readonly registry: RunnerRegistry
  private readonly requests: RunnerRequests
  private readonly turns: RunnerTurns
  private readonly pilotTurns: PilotTurns | null
  private readonly managed: ManagedComputer
  private managedTurns: PilotTurns | null = null
  private readonly access: AccountAccess
  /** Runners whose login service is being uninstalled: latched out of new turns and maintenance. */
  private readonly unavailable = new Set<string>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    const secret = hasKey(env, "VEX_INSTABOX_PILOT") ? env.VEX_INSTABOX_PILOT : null

    const pilot = isString(secret) ? InstaBoxPilot.forUser(secret, ctx.id.name) : null
    // One definition of "online" for Settings and for turn/request routing: a socket that is still
    // open and not latched out by an in-flight uninstall.
    const online = (runnerId: string) =>
      !this.unavailable.has(runnerId) && this.currentSockets(runnerId).length > 0
    const send = (runnerId: string, message: ToRunner) => this.send(runnerId, message)

    this.registry = new RunnerRegistry(ctx.storage, ctx, online)

    this.requests = new RunnerRequests(this.registry, online, send)
    this.turns = new RunnerTurns(this.registry, online, send)
    this.pilotTurns = pilot ? this.pilotTurnsFor(pilot) : null
    this.access = new AccountAccess(env, ctx.id.name)
    const provider = env.INSTABOX_API_KEY ? new ManagedInstaBox(env.INSTABOX_API_KEY) : null

    this.managed = new ManagedComputer(
      ctx.storage,
      this.registry,
      provider,
      env.VEX_ORIGIN,
      env.GATEWAY_SECRET,
      ctx.id.name ?? "",
    )
    void ctx.blockConcurrencyWhile(async () => {
      await this.managed.load()
      this.configureManagedTurns()

      const unbound = ctx.getWebSockets().filter((socket) => {
        const [runnerId] = ctx.getTags(socket)
        const generation = runnerId ? this.registry.pairingGeneration(runnerId) : null

        return !readRunnerSocketBinding(socket, generation)
      })

      this.closeForReconnect(unbound)
    })
    // Keepalive pings are answered without waking the hub from hibernation.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(RUNNER_PING, RUNNER_PONG))
  }

  /** A one-time code (10 minutes) to pair a Vex runner. */
  createPairCode() {
    return this.registry.createPairCode()
  }

  /** Spends a pairing code: registers the runner and returns its secret, shown this once. */
  async pair(code: string, name: string): Promise<{ runnerId: string; secret: string } | null> {
    return this.registry.pair(code, name)
  }

  /** The paired runners for Settings: online state, version, and whether each needs an update. */
  listRunners(): RunnerSummary[] {
    return this.registry.listRunners()
  }

  /** Status for this account's own Vex cloud computer. */
  async getManagedComputer(): Promise<ManagedComputerStatus> {
    const status = this.managed.status()

    if (status.state !== "available") return status

    if (this.env.VEX_MANAGED_COMPUTERS_ENABLED !== "true") return { state: "unavailable" }

    const userId = this.ctx.id.name
    const allowed = userId && (await hasPaidComputerAccess(this.env, userId))

    return allowed ? status : { state: "unavailable" }
  }

  /** Whether this runner belongs to the account's managed computer. */
  ownsManagedComputer(runnerId: string): boolean {
    return this.managed.owns(RunnerIdInput.parse({ runnerId }).runnerId)
  }

  /** Creates or resumes setup for the signed-in account's one subscribed computer. */
  async provisionManagedComputer(): Promise<string> {
    if (this.env.VEX_MANAGED_COMPUTERS_ENABLED !== "true") {
      throw new Error("Vex cloud computer setup is unavailable.")
    }

    const userId = this.ctx.id.name
    const allowed = userId && (await hasPaidComputerAccess(this.env, userId))

    if (!allowed) throw new Error("An active Vex subscription is required.")

    await this.managed.provision()
    this.configureManagedTurns()

    if (!this.managedTurns) throw new Error("Your Vex cloud computer is not ready yet.")

    return this.managedTurns.runnerId
  }

  /** Removes the paid computer, returning the runner ID so the caller can unassign its bots. */
  async removeManagedComputer(): Promise<ManagedComputerRemoval> {
    const removed = await this.managed.remove()

    this.configureManagedTurns()

    return removed
  }

  /** Acknowledges that the removed computer no longer has bot assignments. */
  async finishManagedComputerRemoval(runnerId: string): Promise<void> {
    await this.managed.finishRemoval(RunnerIdInput.parse({ runnerId }).runnerId)
  }

  private configureManagedTurns(): void {
    const machine = this.managed.machine()

    if (machine && this.managedTurns?.runnerId === machine.runnerId) return

    this.managedTurns = machine ? this.pilotTurnsFor(machine, true) : null
  }

  /** Renames a paired computer. The cloud computer keeps its own name. */
  async renameRunner(runnerId: string, name: string): Promise<void> {
    if (this.managed.owns(runnerId)) throw new Error("The cloud computer keeps its name.")

    if (!this.registry.renameRunner(runnerId, name)) {
      throw new Error("That computer is no longer paired. Refresh Settings → Computers.")
    }
  }

  /**
   * Forgets a runner: its token stops working and its connection closes. A removed pilot computer
   * loses its turn claim with it, so pairing it again starts clean.
   */
  async deleteRunner(runnerId: string): Promise<void> {
    if (this.managed.owns(runnerId))
      throw new Error("Remove this computer from its cloud settings.")

    const pilot = this.pilotTurns?.runnerId === runnerId ? this.pilotTurns : null

    pilot?.cancel()

    // The removal lands first: its claim expires on its own, so clearing it cannot gate it.
    this.registry.deleteRunner(runnerId)
    await this.ctx.storage.transaction(async (txn) => {
      const receipts = await txn.list({ prefix: UNINSTALL_PREFIX })

      for (const [key, value] of receipts) {
        const receipt = UninstallReceipt.safeParse(value)

        if (
          receipt.success &&
          receipt.data.runnerId === runnerId &&
          receipt.data.outcome === "pending"
        ) {
          await txn.delete(key)
        }
      }
    })

    if (pilot) {
      await pilot.forget().catch(() => {
        console.warn("Could not clear the removed InstaBox runner's claim. It will expire.")
      })
    }
  }

  /**
   * Asks one paired standalone runner to remove its login service, and forgets the pairing only if
   * that exact machine confirms. The runner is latched out of new turns and maintenance from here
   * until the operation resolves; a refusal or timeout leaves the server pairing untouched.
   */
  async uninstallService(runnerId: string, requestId: string): Promise<string | null> {
    RunnerIdInput.parse({ runnerId })
    z.uuid().parse(requestId)

    if (this.unavailable.has(runnerId)) {
      throw new Error("This runner is already being uninstalled.")
    }

    if (this.pilotTurns?.runnerId === runnerId || this.managed.owns(runnerId)) {
      return "An InstaBox computer cannot uninstall its login service here."
    }

    if (this.turns.active(runnerId)) {
      return "Wait for this runner's current turn to finish before uninstalling."
    }

    // The request is sent synchronously. Latch before awaiting its reply so no new work starts
    // while the runner removes its service.
    await this.ctx.storage.put(`${UNINSTALL_PREFIX}${requestId}`, {
      runnerId,
      outcome: "pending",
    })
    const confirmed = this.requests.uninstall(runnerId, requestId)

    this.unavailable.add(runnerId)

    try {
      try {
        await confirmed
      } catch (cause) {
        if (isUninstallUnresolved(cause)) throw cause

        const key = `${UNINSTALL_PREFIX}${requestId}`
        const receipt = UninstallReceipt.safeParse(await this.ctx.storage.get(key))

        if (receipt.success && receipt.data.outcome === "pending")
          await this.ctx.storage.delete(key)

        return errorMessage(cause, "The computer did not confirm the uninstall.")
      }

      await this.deleteRunner(runnerId)

      return null
    } finally {
      this.unavailable.delete(runnerId)
    }
  }

  /** Whether a runner's id and secret match a paired runner: for its plain HTTPS calls. */
  async verifyRunner(runnerId: string, secret: string, ciPoll = false): Promise<boolean> {
    const input = RunnerVerification.safeParse({ runnerId, secret, ciPoll })

    if (!input.success) return false

    return this.registry.verifyRunner(input.data.runnerId, input.data.secret, input.data.ciPoll)
  }

  /** Whether the CI process on this pairing has contacted the broker recently. */
  hasRecentCiContact(input: RunnerIdInput): boolean {
    const { runnerId } = RunnerIdInput.parse(input)

    return !this.unavailable.has(runnerId) && this.registry.hasRecentCiContact(runnerId)
  }

  /** Disconnects paired runners when their account is disabled. */
  disconnectAccount(): void {
    this.registry.clearCiContacts()
    this.pilotTurns?.cancel()
    this.managedTurns?.cancel()

    this.turns.cancelAll()

    closeSessionSockets(this.ctx.getWebSockets(), RUNNER_ACCOUNT_DISABLED_CLOSE, "Account disabled")
  }

  /** `/runner/connect`: a runner's WebSocket, after its secret checks out. */
  override async fetch(request: Request): Promise<Response> {
    return this.ctx.blockConcurrencyWhile(async () => {
      const runnerId = request.headers.get("x-runner-id") ?? ""
      const secret = request.headers.get("x-runner-secret") ?? ""
      const generation = await this.registry.verifyPairingGeneration(runnerId, secret)

      if (!generation) {
        return new Response("Unknown runner; pair it again", { status: 401 })
      }

      const userId = request.headers.get("x-runner-user")

      const disabled = !userId || (await isDisabled(this.env, userId))

      if (disabled || this.registry.pairingGeneration(runnerId) !== generation) {
        return new Response("Unauthorized", { status: 401 })
      }

      if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected a WebSocket", { status: 426 })
      }

      // One live connection per runner: a reconnect replaces the old one.
      if (!replaceRunnerSockets(this.ctx.getWebSockets(runnerId), generation)) {
        return new Response("The previous runner connection could not close. Try again.", {
          status: 503,
        })
      }

      const pair = new WebSocketPair()

      this.ctx.acceptWebSocket(pair[1], [runnerId])
      pair[1].serializeAttachment({ generation, helloAt: null })
      this.registry.touch(runnerId)

      return new Response(null, { status: 101, webSocket: pair[0] })
    })
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    await this.ctx.blockConcurrencyWhile(async () => {
      const userId = this.ctx.id.name
      const disabled = await this.access.disabled(Date.now())

      if (disabled) {
        if (userId) this.ctx.waitUntil(disconnectBlockedAccount(this.env, userId))

        this.disconnectAccount()

        return
      }

      const [runnerId] = this.ctx.getTags(socket)

      if (!runnerId || socket.readyState !== WebSocket.OPEN) return

      const binding = readRunnerSocketBinding(socket, this.registry.pairingGeneration(runnerId))

      if (!binding) {
        this.closeForReconnect([socket])

        return
      }

      await this.handleMessage(socket, runnerId, binding.generation, data)
    })
  }

  private async handleMessage(
    socket: WebSocket,
    runnerId: string,
    generation: string,
    data: string | ArrayBuffer,
  ): Promise<void> {
    let message: FromRunner

    try {
      message = FromRunner.parse(JSON.parse(isString(data) ? data : new TextDecoder().decode(data)))
    } catch {
      return
    }

    this.registry.touch(runnerId)

    if (message.type === "hello") {
      this.registry.recordHello(runnerId, message)
      this.turns.hello(runnerId, message)

      const wakes = this.pilotTurns?.runnerId === runnerId || this.managed.owns(runnerId)

      if (wakes && message.protocol >= MIN_RUNNER_PROTOCOL) {
        socket.serializeAttachment({ generation, helloAt: Date.now() })
      }

      return
    }

    if (message.type === "ping") {
      socket.send(RUNNER_PONG)

      return
    }

    if (message.type === "service.uninstalled") {
      const key = `${UNINSTALL_PREFIX}${message.requestId}`

      await this.ctx.storage.transaction(async (txn) => {
        const receipt = UninstallReceipt.safeParse(await txn.get(key))

        if (
          !receipt.success ||
          receipt.data.runnerId !== runnerId ||
          receipt.data.outcome !== "pending"
        )
          return

        await txn.put(key, { runnerId, outcome: message.error ? "refused" : "removed" })
        await txn.setAlarm(Date.now() + 1000)
      })
    }

    this.turns.handle(runnerId, message)
    this.requests.handle(message, runnerId)
  }

  /** Retries confirmed uninstall cleanup without waiting on a user hub callback inside its RPC. */
  override async alarm(): Promise<void> {
    const receipts = await this.ctx.storage.list({ prefix: UNINSTALL_PREFIX })
    const pending = [...receipts].flatMap(([key, value]) => {
      const receipt = UninstallReceipt.safeParse(value)

      if (!receipt.success || receipt.data.outcome === "pending") return []

      return [{ key, ...receipt.data }]
    })

    if (pending.length === 0) return

    await this.ctx.storage.setAlarm(Date.now() + 5_000)

    for (const receipt of pending) {
      const userId = this.ctx.id.name

      if (!userId) continue

      if (receipt.outcome === "removed") this.registry.deleteRunner(receipt.runnerId)

      const input = {
        runnerId: receipt.runnerId,
        requestId: receipt.key.slice(UNINSTALL_PREFIX.length),
        removed: receipt.outcome === "removed",
      }

      this.ctx.waitUntil(
        this.env.USER_HUB.getByName(userId)
          .finishRunnerUninstall(input)
          .then(() => this.ctx.storage.delete(receipt.key))
          .catch(() => undefined),
      )
    }
  }

  override webSocketClose(socket: WebSocket): void {
    this.disconnected(socket)
  }

  override webSocketError(socket: WebSocket): void {
    this.disconnected(socket)
  }

  /**
   * Runs one CLI turn on a runner (DO RPC from the bot's BotAgent): events and permission asks
   * go to `bridge` as they arrive; resolves with the turn's result.
   */
  runTurn(
    runnerId: string,
    turn: RunnerTurn,
    bridge: AcpBridge,
    stopKey: string,
  ): Promise<PilotTurnResult> {
    const parsed = RunnerTurn.parse(turn)

    if (this.managed.owns(runnerId)) {
      if (this.managed.machine() && this.managedTurns) {
        return this.managedTurns.run(parsed, bridge, stopKey)
      }

      return Promise.resolve({
        kind: "undelivered-pilot",
        message: "Your Vex cloud computer is unavailable. Check it in Settings → Computers.",
      })
    }

    if (this.pilotTurns?.runnerId === runnerId) {
      return this.pilotTurns.run(parsed, bridge, stopKey)
    }

    return this.turns.runTurn(runnerId, parsed, bridge, stopKey)
  }

  /** Wires a pilot turn to this hub: the registry, the sockets, the turns relay and the account. */
  private pilotTurnsFor(pilot: PilotMachine, managed = false): PilotTurns {
    return new PilotTurns(pilot, {
      storage: this.ctx.storage,
      run: (runnerId, turn, bridge, stopKey, lease) =>
        this.turns.runTurn(runnerId, turn, bridge, stopKey, lease),
      disabled: async () => {
        const userId = this.ctx.id.name

        if (!userId) return true

        if (managed) return !(await hasPaidComputerAccess(this.env, userId))

        return isDisabled(this.env, userId)
      },
      paired: (runnerId) => this.registry.rows().some((row) => row.id === runnerId),
      capable: (runnerId, capability) => this.registry.capable(runnerId, capability),
      ready: (runnerId, since) => this.pilotRunnerReady(runnerId, since),
      wait: (ms, signal) => scheduler.wait(ms, { signal }),
      now: () => Date.now(),
    })
  }

  private pilotRunnerReady(runnerId: string, since: number): boolean {
    return this.currentSockets(runnerId).some(({ socket, helloAt }) => {
      const ping = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0

      return helloAt !== null && Math.max(helloAt, ping) >= since
    })
  }

  /** Stops a turn started with this `stopKey`: the runner cancels its prompt. */
  stopTurn(stopKey: string): void {
    this.pilotTurns?.stop(stopKey)
    this.managedTurns?.stop(stopKey)
    this.turns.stopTurn(stopKey)
  }

  /**
   * Sends a message into a turn started with this `stopKey`, on a runner that can steer. A runner
   * that cannot, or does not answer in time, gets `unsupported` or `failed`: the bot then stops
   * the turn and runs the message next.
   */
  steerTurn(stopKey: string, text: string): Promise<SteerOutcome> {
    return this.turns.steerTurn(stopKey, text)
  }

  /** The models an engine offers on a runner, asked of its CLI there. */
  listModels(runnerId: string, engineId: RunnerEngine): Promise<AcpModel[]> {
    return this.requests.listModels(runnerId, engineId)
  }

  /**
   * Puts a bot's folder on a runner back to a checkpoint (DO RPC from the bot's BotAgent, which
   * refuses while a turn runs). Rejects when the runner is offline, too old, or cannot do it.
   */
  restoreFiles(input: RunnerRestoreInput): Promise<RestoreResult> {
    const parsed = RunnerRestoreInput.parse(input)

    return this.requests.restoreFiles(parsed)
  }

  /** Whether a desktop app is online to check views (`html_preview` is offered only then). */
  canPreview(): boolean {
    return this.requests.canPreview()
  }

  /** Whether an online runner can score a proposed action locally with `auto-200m-2`. */
  canGuard(): boolean {
    return this.requests.canGuard()
  }

  /** Scores one formatted `auto-200m-2` prompt on the runner that can, failing closed on timeout. */
  reviewWithGuard(prompt: string): Promise<{ ok: boolean; pDeny?: number; error?: string }> {
    return this.requests.reviewWithGuard(prompt)
  }

  /**
   * Loads a bot's view in a hidden window of the user's desktop app and returns how it laid out
   * and what it logged. Rejects when no desktop app is online or it does not answer in time.
   */
  previewView(input: PreviewViewInput): Promise<ViewPreview> {
    const parsed = PreviewViewInput.parse(input)

    return this.requests.previewView(parsed)
  }

  /**
   * A folder on a runner and its child folders (DO RPC from the UserHub), for adding a project:
   * the home folder when no path is given. The runner refuses anything outside the home.
   */
  async listDirs(input: ListDirsInput): Promise<DirListing> {
    const parsed = ListDirsInput.parse(input)

    return this.requests.listDirs(parsed)
  }

  /**
   * Removes a worktree chat's worktree on its runner (DO RPC from the chat's BotAgent), and its
   * branch when asked and git calls it merged. The runner refuses while a turn works in it.
   */
  async removeWorktree(input: RunnerWorktreeRemoveInput): Promise<WorktreeRemoval> {
    const parsed = RunnerWorktreeRemoveInput.parse(input)

    return this.requests.removeWorktree(parsed)
  }

  /**
   * Runs one git action the user clicked in a project chat's folder on its runner (DO RPC from the
   * chat's BotAgent): status, commit, push or a pull request.
   */
  async runGit(input: RunnerGitInput): Promise<GitResult> {
    const parsed = RunnerGitInput.parse(input)

    return this.requests.runGit(parsed)
  }

  /**
   * Runs one scoped vault action on the runner named in `input` (DO RPC from the user's own hub):
   * read, search, create, replace or inspect notes under a real Obsidian vault in the home folder.
   */
  async obsidian(input: RunnerObsidianInput): Promise<string> {
    const parsed = RunnerObsidianInput.parse(input)

    return this.requests.obsidian(parsed)
  }

  /** An online runner that can run `engineId`, if any (an outdated one still lists models). */
  onlineRunnerFor(engineId: RunnerEngine): string | null {
    return this.registry.onlineRunnerFor(engineId)
  }

  private send(runnerId: string, message: ToRunner): void {
    for (const { socket } of this.currentSockets(runnerId)) {
      socket.send(JSON.stringify(message))
    }
  }

  private currentSockets(runnerId: string): { socket: WebSocket; helloAt: number | null }[] {
    const generation = this.registry.pairingGeneration(runnerId)

    return this.ctx.getWebSockets(runnerId).flatMap((socket) => {
      if (socket.readyState !== WebSocket.OPEN) return []

      const binding = readRunnerSocketBinding(socket, generation)

      return binding ? [{ socket, helloAt: binding.helloAt }] : []
    })
  }

  private closeForReconnect(sockets: WebSocket[]): void {
    try {
      closeSessionSockets(sockets, 4000, "Replaced")
    } catch {
      console.warn("Could not close all replaced runner sockets")
    }
  }

  /** A runner's socket closed. Its turns wait for it to come back, or fail at once if they cannot. */
  private disconnected(socket: WebSocket): void {
    const [runnerId = ""] = this.ctx.getTags(socket)

    // A reconnect closes the old socket after the new one is in: nothing was lost then.
    const replaced = this.currentSockets(runnerId).some(({ socket: peer }) => peer !== socket)

    if (replaced) return

    this.turns.disconnected(runnerId)
  }
}
