import type { PermissionAsk } from "@vex/core/engines/acp-events"
import { cliScope } from "@vex/core/engines/cli-scope"
import {
  MIN_RUNNER_PROTOCOL,
  RUNNER_OFFLINE_GRACE_MS,
  type FromRunner,
  type RunnerTurn,
  type RunnerTurnMessage,
  type SteerOutcome,
  type ToRunner,
} from "@vex/core/protocol/runner"
import { isError, isUndefined } from "@vex/core/utils/guards"
import type { AcpBridge, AcpTurnResult } from "@vex/engines/acp-client"

import { PILOT_CAPABILITIES } from "./instabox"
import { type RunnerRegistry, tooOld, updateHint } from "./registry"
import { RESERVATION_GRACE_MS } from "./reservation"

/**
 * A turn with no word from its runner for this long fails (the runner may have hung). The clock
 * stops while a permission ask waits on the person: the runner is quiet because it is waiting too.
 */
export const TURN_SILENCE_MS = 10 * 60_000

/** The hub acknowledges a turn's messages every this many, so the runner can free its buffer. */
const ACK_EVERY = 32

const LEASE_EXPIRED = "The InstaBox task lease expired during the turn."

interface TurnLease {
  expiresAt: number
  /** False when attempting to send a start, true when the runner can no longer be working on it. */
  deliveryChanged: (settled: boolean) => void
}

/** A turn waiting on a runner: where its events go, how far it got, and how it ends. */
interface PendingTurn {
  runnerId: string
  /** The turn as sent, to send again if the runner never got it. */
  turn: RunnerTurn
  bridge: AcpBridge
  resolve: (result: AcpTurnResult) => void
  reject: (error: Error) => void
  /** The last message `seq` received from the runner; anything at or below it is a replay. */
  seq: number
  /** The last `seq` the bridge took, in order; acknowledgements never pass it. */
  committed: number
  /** The last `seq` acknowledged to the runner. */
  acked: number
  /** Received messages reach the bridge one at a time, in `seq` order, along this chain. */
  delivery: Promise<void>
  /** Permission answers given, by ask id: resent when the runner reconnects still waiting. */
  answers: Map<string, boolean>
  /** Asks the bot has not answered yet; the silence timer is off while any is open. */
  openAsks: Set<string>
  /** Whether the user stopped it: resent as `turn.cancel` when the runner reconnects. */
  cancelled: boolean
  lease: TurnLease | undefined
  deadline: ReturnType<typeof setTimeout> | null
  silence: ReturnType<typeof setTimeout>
  /** Running while the runner is disconnected; the turn fails when it fires. */
  offline: ReturnType<typeof setTimeout> | null
}

interface PendingSteer {
  runnerId: string
  resolve: (outcome: SteerOutcome) => void
}

/** How long a steer waits before reporting an unconfirmed receipt. */
const STEER_ANSWER_MS = 10_000

/**
 * A leased turn the hub ended (expired, gap, lost runner) while the runner may still be working on
 * it. Its machine stays claimed until the runner shows the turn is gone.
 */
interface EndedTurn {
  runnerId: string
  lease: TurnLease
}

/** Owns delivery, replay, cancellation, and settlement for the hub's live turns. */
export class RunnerTurns {
  private readonly turns = new Map<string, PendingTurn>()
  /** Steers sent to a runner, waiting for its `turn.steered`, by steer id. */
  private readonly steerRequests = new Map<string, PendingSteer>()
  /** The caller's stop key → this hub's turn id, while the turn runs. */
  private readonly stopKeys = new Map<string, string>()
  /** Leased turns ended here but perhaps not on the runner, by turn id. */
  private readonly ended = new Map<string, EndedTurn>()

  constructor(
    private readonly registry: Pick<RunnerRegistry, "rows" | "outdated" | "capable">,
    private readonly online: (runnerId: string) => boolean,
    private readonly send: (runnerId: string, message: ToRunner) => void,
  ) {}

  /** Routes parsed turn messages without exposing pending turn state to the facade. */
  handle(runnerId: string, message: FromRunner): void {
    switch (message.type) {
      case "turn.event": {
        const turn = this.take(runnerId, message)

        if (turn) {
          this.deliver(message.turnId, turn, message.seq, false, () =>
            turn.bridge.event(message.event),
          )
        }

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

        // The ask commits once the bridge has it; its answer may take minutes and is resent on
        // reconnect, so later messages do not wait for it.
        this.deliver(message.turnId, turn, message.seq, false, () => {
          turn.openAsks.add(message.askId)
          clearTimeout(turn.silence)

          void Promise.resolve(turn.bridge.permission(ask))
            .catch(() => false)
            .then((allow) => {
              if (this.turns.get(message.turnId) !== turn) return false

              turn.openAsks.delete(message.askId)
              this.keepAlive(message.turnId)

              if (turn.cancelled) return false

              if (this.expireIfOverdue(message.turnId, turn)) return false

              turn.answers.set(message.askId, allow)
              this.send(turn.runnerId, { type: "permission.result", askId: message.askId, allow })

              return allow
            })
        })
        break
      }

      case "turn.done": {
        const turn = this.take(runnerId, message)

        // Settles behind the turn's earlier messages, so the bot never sees the end first.
        if (turn) {
          this.deliver(message.turnId, turn, message.seq, true, () => {
            this.finish(message.turnId, true)?.resolve(message.result)
          })
        }

        break
      }

      case "turn.failed": {
        const turn = this.take(runnerId, message)

        if (turn) {
          this.deliver(message.turnId, turn, message.seq, true, () => {
            this.finish(message.turnId, true)?.reject(new Error(message.error))
          })
        }

        break
      }

      case "turn.steered": {
        const request = this.steerRequests.get(message.steerId)

        if (request?.runnerId === runnerId) request.resolve(message.outcome)

        break
      }
    }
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
    lease?: TurnLease,
  ): Promise<AcpTurnResult> {
    const row = this.registry.rows().find((candidate) => candidate.id === runnerId)
    const name = row?.name ?? "This bot's runner"

    if (!this.online(runnerId)) {
      return Promise.reject(new Error(`${name} is offline. Start it with: bun run runner`))
    }

    // An old runner would take the turn and drop its unnumbered events: say so instead.
    if (row && this.registry.outdated(row))
      return Promise.reject(new Error(updateHint(name, row.version)))

    // An older runner would ignore the project and work in the bot's folder instead.
    if (turn.project && !this.registry.capable(runnerId, "projects")) {
      return Promise.reject(new Error(tooOld(name, "work in projects")))
    }

    if (turn.project?.worktree && !this.registry.capable(runnerId, "worktrees")) {
      return Promise.reject(new Error(tooOld(name, "make worktrees")))
    }

    if (lease) {
      const supported = PILOT_CAPABILITIES.every((capability) =>
        this.registry.capable(runnerId, capability),
      )

      if (!supported) return Promise.reject(new Error(tooOld(name, "run InstaBox turns safely")))

      if (lease.expiresAt <= Date.now()) {
        return Promise.reject(new Error("The InstaBox task lease expired. Try again."))
      }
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
        committed: 0,
        acked: 0,
        delivery: Promise.resolve(),
        answers: new Map(),
        openAsks: new Set(),
        cancelled: false,
        lease,
        deadline: lease
          ? setTimeout(() => this.expire(turnId, LEASE_EXPIRED), lease.expiresAt - Date.now())
          : null,
        silence: setTimeout(() => this.expire(turnId), TURN_SILENCE_MS),
        offline: null,
      })
      lease?.deliveryChanged(false)

      try {
        this.send(runnerId, {
          type: "turn.start",
          turnId,
          turn,
          ...(lease ? { expiresAt: lease.expiresAt } : {}),
        })
      } catch (cause) {
        // Nothing reached the runner, so its machine is free again.
        this.finish(turnId, true)
        reject(isError(cause) ? cause : new Error("Could not send the turn to the runner"))
      }
    })
  }

  /** Prevent queued starts from replaying after the account loses access. */
  cancelAll(): void {
    for (const [turnId, turn] of this.turns) this.requestCancel(turnId, turn)
  }

  /** Whether this runner has a turn running or waiting, including one reconnecting after a drop. */
  active(runnerId: string): boolean {
    for (const turn of this.turns.values()) if (turn.runnerId === runnerId) return true

    return false
  }

  /** Stops a turn started with this `stopKey`: the runner cancels its prompt. */
  stopTurn(stopKey: string): void {
    const turnId = this.stopKeys.get(stopKey)
    const turn = isUndefined(turnId) ? undefined : this.turns.get(turnId)

    if (isUndefined(turnId) || !turn) return

    this.requestCancel(turnId, turn)
  }

  private requestCancel(turnId: string, turn: PendingTurn): void {
    turn.cancelled = true

    try {
      this.send(turn.runnerId, { type: "turn.cancel", turnId })
    } catch {
      // The cancel stays recorded if the socket closed during delivery. Reconnect resends it.
    }
  }

  /**
   * Sends a message into a turn started with this `stopKey`, on a runner that can steer. A runner
   * that cannot steer returns `unsupported`. Once send is attempted, a missing receipt returns
   * `failed` (unconfirmed), never proof that the message was refused.
   */
  steerTurn(stopKey: string, text: string): Promise<SteerOutcome> {
    const turnId = this.stopKeys.get(stopKey)
    const turn = isUndefined(turnId) ? undefined : this.turns.get(turnId)

    if (isUndefined(turnId) || !turn || turn.cancelled) return Promise.resolve("idle")

    if (!this.registry.capable(turn.runnerId, "steer")) return Promise.resolve("unsupported")

    const steerId = crypto.randomUUID()

    return new Promise<SteerOutcome>((resolve) => {
      let timeout: ReturnType<typeof setTimeout> | undefined

      const settle = (outcome: SteerOutcome) => {
        clearTimeout(timeout)

        if (this.steerRequests.delete(steerId)) resolve(outcome)
      }

      this.steerRequests.set(steerId, { runnerId: turn.runnerId, resolve: settle })
      timeout = setTimeout(() => settle("failed"), STEER_ANSWER_MS)

      try {
        this.send(turn.runnerId, { type: "turn.steer", turnId, steerId, text })
      } catch {
        settle("failed")
      }
    })
  }

  /**
   * A runner's `hello`: re-attaches the turns it still holds after registry negotiation. The
   * `welcome` tells it which to replay (after the hub's last `seq`) and which to drop; open asks
   * already answered and stops already asked for are sent again, since they may have been lost.
   */
  hello(runnerId: string, message: Extract<FromRunner, { type: "hello" }>): void {
    // An old runner gets no welcome (it would not understand it) and no turns; runTurn says why.
    if (message.protocol < MIN_RUNNER_PROTOCOL) return

    const pilotCapable = PILOT_CAPABILITIES.every((capability) =>
      message.capabilities.includes(capability),
    )
    const held = new Map(message.turns.map((live) => [live.turnId, live]))
    const resume: { turnId: string; seq: number }[] = []
    const drop: string[] = []

    for (const live of message.turns) {
      const turn = this.turns.get(live.turnId)

      if (
        turn?.runnerId === runnerId &&
        (!turn.lease || pilotCapable) &&
        !this.expireIfOverdue(live.turnId, turn)
      ) {
        resume.push({ turnId: live.turnId, seq: turn.seq })
      } else {
        drop.push(live.turnId)
      }
    }

    this.send(runnerId, { type: "welcome", resume, drop })

    // A pilot-capable runner's hello lists every turn it still holds: one it no longer lists is gone.
    if (pilotCapable) {
      for (const [turnId, ended] of this.ended) {
        if (ended.runnerId === runnerId && !held.has(turnId)) this.settleEnded(turnId)
      }
    }

    for (const [turnId, turn] of this.turns) {
      if (turn.runnerId !== runnerId) continue

      if (this.expireIfOverdue(turnId, turn)) continue

      if (turn.lease && !pilotCapable) {
        // The previous runner may still be cleaning up. Keep its claim until expiry.
        this.expire(turnId, "Update the InstaBox runner before starting another turn.")

        continue
      }

      const live = held.get(turnId)

      if (live) {
        this.reattach(turnId, turn, live.asks)
        continue
      }

      if (turn.cancelled) {
        this.finish(turnId, true)?.reject(new Error("The turn was stopped."))
        continue
      }

      // It never reached the runner (lost with the old socket): send it again.
      if (turn.seq === 0) {
        this.reattach(turnId, turn, [])
        this.send(runnerId, {
          type: "turn.start",
          turnId,
          turn: turn.turn,
          ...(turn.lease ? { expiresAt: turn.lease.expiresAt } : {}),
        })
        continue
      }

      // The reconnecting runner verified adapter cleanup before it sent hello.
      this.finish(turnId, true)?.reject(
        new Error("The runner restarted during the turn, so the turn stopped. Send it again."),
      )
    }
  }

  /** Puts a turn back on its runner's new socket and resends what may have been lost. */
  private reattach(turnId: string, turn: PendingTurn, openAsks: string[]): void {
    if (turn.offline) clearTimeout(turn.offline)

    turn.offline = null
    this.keepAlive(turnId)

    if (turn.cancelled) {
      this.requestCancel(turnId, turn)

      return
    }

    for (const askId of openAsks) {
      const allow = turn.answers.get(askId)

      if (!isUndefined(allow)) this.send(turn.runnerId, { type: "permission.result", askId, allow })
    }
  }

  /** Starts recovery for a lost runner connection; replacement sockets are filtered by the facade. */
  disconnected(runnerId: string): void {
    const resumable = this.registry.capable(runnerId, "resume")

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
      }, RUNNER_OFFLINE_GRACE_MS)
    }
  }
  /**
   * Takes one numbered turn message: a replay already seen is skipped and a gap (messages lost
   * while offline) fails the turn. `deliver` acknowledges it once the bridge has it.
   */
  private take(runnerId: string, message: RunnerTurnMessage): PendingTurn | null {
    const turn = this.turns.get(message.turnId)
    const terminal = message.type === "turn.done" || message.type === "turn.failed"

    if (!turn) {
      // A turn the hub already ended: once the runner's side ends too, let it free the turn, and
      // its machine.
      if (terminal) {
        this.send(runnerId, { type: "turn.ack", turnId: message.turnId, seq: message.seq })

        if (this.ended.get(message.turnId)?.runnerId === runnerId) this.settleEnded(message.turnId)
      }

      return null
    }

    if (turn.runnerId !== runnerId) return null

    if (!terminal && this.expireIfOverdue(message.turnId, turn)) return null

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

    return turn
  }

  /**
   * Hands one received message to the bridge behind the turn's earlier ones. It counts as
   * committed, and is acknowledged every so often, only after `work` succeeds. A terminal
   * message is acknowledged once the earlier ones are in, then settles the turn. A failed
   * delivery fails the turn unacknowledged.
   */
  private deliver(
    turnId: string,
    turn: PendingTurn,
    seq: number,
    terminal: boolean,
    work: () => void | Promise<void>,
  ): void {
    turn.delivery = turn.delivery
      .then(() => this.deliverNext(turnId, turn, seq, terminal, work))
      .catch(() => {
        if (this.turns.get(turnId) !== turn) return

        this.expire(turnId, "The turn's progress could not reach the bot. Send it again.")
      })
  }

  /** One step of `deliver`, run once every earlier message of the turn has been delivered. */
  private async deliverNext(
    turnId: string,
    turn: PendingTurn,
    seq: number,
    terminal: boolean,
    work: () => void | Promise<void>,
  ): Promise<void> {
    // Ended while waiting (expired, stopped, gap): nobody is listening any more.
    if (this.turns.get(turnId) !== turn) return

    if (terminal) {
      this.commit(turnId, turn, seq, true)
      await work()

      return
    }

    await work()
    this.commit(turnId, turn, seq, false)
  }

  /** Records `seq` as delivered and lets the runner free its buffer when an ack is due. */
  private commit(turnId: string, turn: PendingTurn, seq: number, terminal: boolean): void {
    turn.committed = seq

    const due = terminal || turn.committed - turn.acked >= ACK_EVERY

    if (!due) return

    turn.acked = turn.committed
    this.send(turn.runnerId, { type: "turn.ack", turnId, seq: turn.committed })
  }

  private keepAlive(turnId: string): void {
    const turn = this.turns.get(turnId)

    if (!turn) return

    clearTimeout(turn.silence)

    if (turn.openAsks.size > 0) return

    turn.silence = setTimeout(() => this.expire(turnId), TURN_SILENCE_MS)
  }

  /**
   * Fails a turn whose runner sent a message this server could not read. Dropping it would surface
   * later as a misleading sequence gap.
   */
  unreadable(runnerId: string, turnId: string): void {
    const turn = this.turns.get(turnId)

    if (turn?.runnerId !== runnerId) return

    this.expire(
      turnId,
      "The runner sent a message this server does not understand. Update Vex and the runner, then send it again.",
    )
  }

  /** The runner showed an ended turn is gone: its machine may take the next turn. */
  private settleEnded(turnId: string): void {
    const ended = this.ended.get(turnId)

    this.ended.delete(turnId)
    ended?.lease.deliveryChanged(true)
  }

  private expire(turnId: string, error = "The runner stopped answering"): void {
    const turn = this.finish(turnId)

    if (!turn) return

    turn.reject(new Error(error))
    // In case it is still working on it: nobody is waiting any more.
    this.send(turn.runnerId, { type: "turn.cancel", turnId })
  }

  /** Check the clock at the socket as well as using a timer, which can run after a reconnect. */
  private expireIfOverdue(turnId: string, turn: PendingTurn): boolean {
    if (!turn.lease || turn.lease.expiresAt > Date.now()) return false

    this.expire(turnId, LEASE_EXPIRED)

    return true
  }

  /**
   * Forgets a live turn. `settled` says the runner can no longer be working on it; otherwise a
   * leased turn is remembered until the runner shows it is gone, so its machine can be freed then.
   */
  private finish(turnId: string, settled = false): PendingTurn | null {
    const turn = this.turns.get(turnId)

    if (!turn) return null

    if (turn.lease && settled) turn.lease.deliveryChanged(true)

    if (turn.lease && !settled) this.rememberEnded(turnId, turn.runnerId, turn.lease)

    clearTimeout(turn.silence)

    if (turn.deadline) clearTimeout(turn.deadline)

    if (turn.offline) clearTimeout(turn.offline)

    this.turns.delete(turnId)

    for (const [key, id] of this.stopKeys) if (id === turnId) this.stopKeys.delete(key)

    return turn
  }

  private rememberEnded(turnId: string, runnerId: string, lease: TurnLease): void {
    const now = Date.now()

    // A claim lapses on its own after its lease and grace, so older entries have nothing to free.
    for (const [id, ended] of this.ended) {
      if (ended.lease.expiresAt + RESERVATION_GRACE_MS <= now) this.ended.delete(id)
    }

    this.ended.set(turnId, { runnerId, lease })
  }
}
