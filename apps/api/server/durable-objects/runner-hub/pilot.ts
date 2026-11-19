import type { RunnerTurn } from "@vex/core/protocol/runner"
import type { AcpBridge, AcpTurnResult } from "@vex/engines/acp-client"

import { LEASE_MS, type PilotMachine } from "./instabox"
import { PilotReservation, RESERVATION_GRACE_MS } from "./reservation"

/** How long a machine has to answer a turn: the limits check, the start, and the runner's reconnect. */
const PILOT_START_MS = 90_000

/** How often the hub looks for the runner's fresh hello while the machine starts. */
const RECONNECT_POLL_MS = 250

const UNPAIRED = "Pair this InstaBox computer before using it."
const OUTDATED = "Update the InstaBox runner and connect it before using automatic wake."

/**
 * A claim that is still live is a turn the machine may be working on right now. It is held until
 * the lease of that turn ends, plus a minute of grace: never as little as a moment.
 */
const BUSY =
  "This InstaBox computer is still finishing its last turn. Send this one again once that turn ends."

const STOPPED = "The InstaBox turn was stopped before the runner was ready."

const START_TIMEOUT =
  "The InstaBox computer did not come back in time. Start it from InstaBox, then send this again."

/** The machine was never asked to start: the limits check or the claim outlasted the wait. */
const PREPARE_TIMEOUT = "InstaBox did not answer in time. Try again."

/** Everything one pilot turn touches, so the lifecycle can be tested without a Durable Object. */
export interface PilotDeps {
  /** Where the machine's one live turn is claimed, durably: see {@link PilotReservation}. */
  readonly storage: Pick<DurableObjectStorage, "get" | "put" | "delete" | "transaction">
  /** Runs the turn on the awake runner, with the deadline the lease imposes. */
  run(
    runnerId: string,
    turn: RunnerTurn,
    bridge: AcpBridge,
    stopKey: string,
    lease: { expiresAt: number; deliveryChanged: (settled: boolean) => void },
  ): Promise<AcpTurnResult>
  /** Whether the account may still run turns. */
  disabled(): Promise<boolean>
  /** Gives back the owner's monthly turn: this one never reached the machine. */
  refund(): Promise<void>
  /** Whether this hub still has that runner paired. */
  paired(runnerId: string): boolean
  /** Whether the runner advertised a capability in its last hello. */
  capable(runnerId: string, capability: string): boolean
  /** Whether the runner has a socket that said hello since `since`. */
  ready(runnerId: string, since: number): boolean
  /** Waits before looking for the runner again. */
  wait(ms: number, signal: AbortSignal): Promise<void>
  now(): number
  /** How long a wake may take before the turn gives up on it. */
  patienceMs?: number
}

/**
 * A pilot turn end to end: claim the machine, wake it under a task lease, wait for the runner to
 * reconnect, run the turn inside the lease, and leave the machine releasable however it ended.
 * The claim is durable and time-bounded, so a hub that dies mid-turn leaves nothing stranded.
 */
export class PilotTurns {
  /** Every turn still being started, by its own key: an attempt that loses the claim must not hide another's. */
  private readonly starting = new Map<string, AbortController>()

  constructor(
    private readonly pilot: PilotMachine,
    private readonly deps: PilotDeps,
  ) {}

  /** The runner this pilot drives; only turns for it take this path. */
  get runnerId(): string {
    return this.pilot.runnerId
  }

  private get patienceMs(): number {
    return this.deps.patienceMs ?? PILOT_START_MS
  }

  /** Runs one turn on the pilot machine, waking it first if it is paused. */
  async run(turn: RunnerTurn, bridge: AcpBridge, stopKey: string): Promise<AcpTurnResult> {
    const { runnerId } = this.pilot

    if (!this.deps.paired(runnerId)) throw new Error(UNPAIRED)

    if (!this.deps.capable(runnerId, "turn-deadline")) throw new Error(OUTDATED)

    const stop = new AbortController()
    const patience = AbortSignal.timeout(this.patienceMs)
    const signal = AbortSignal.any([stop.signal, patience])
    const leaseId = crypto.randomUUID()
    const reservation = new PilotReservation(this.deps.storage, runnerId)
    const claimedAt = this.deps.now()
    // The claim covers the whole wake plus the lease it is about to buy: until then, nothing else.
    const held = claimedAt + this.patienceMs + LEASE_MS + RESERVATION_GRACE_MS

    // Set before the first await, so a stop that lands during the claim still reaches this turn.
    this.starting.set(stopKey, stop)

    let claimed = false
    let leaseAttempted = false
    let dispatched = false
    // True from the moment a `turn.start` is sent until the runner says how the turn ended: a turn
    // in this state may still be running on the machine, so its claim has to outlive this call.
    let inFlight = false

    try {
      claimed = await reservation.claim(leaseId, held, claimedAt)

      if (!claimed) throw new Error(BUSY)

      signal.throwIfAborted()
      await this.pilot.checkLimits(signal)
      signal.throwIfAborted()

      const since = this.deps.now()

      // Before the call, not after: a wake whose answer was lost still bought a lease.
      leaseAttempted = true

      const expiresAt = await this.pilot.wake(leaseId, signal)

      await reservation.extend(leaseId, expiresAt + RESERVATION_GRACE_MS)
      await this.waitReady(since, signal)

      if (await this.deps.disabled()) throw new Error("Account disabled")

      signal.throwIfAborted()

      if (!this.deps.ready(runnerId, since)) {
        throw new Error("The InstaBox runner disconnected before the turn started. Try again.")
      }

      dispatched = true

      return await this.deps.run(runnerId, turn, bridge, stopKey, {
        expiresAt,
        deliveryChanged: (confirmed) => {
          inFlight = !confirmed
        },
      })
    } catch (cause) {
      if (!dispatched && patience.aborted && !stop.signal.aborted) {
        throw new Error(leaseAttempted ? START_TIMEOUT : PREPARE_TIMEOUT, { cause })
      }

      throw cause
    } finally {
      try {
        if (leaseAttempted) {
          await this.pilot.release(leaseId).catch(() => {
            console.warn("Could not release the InstaBox task lease. It will expire.")
          })
        }

        // A delivery that never settled may still be running: its claim expires on its own.
        if (claimed && !inFlight) await reservation.release(leaseId).catch(() => undefined)
      } finally {
        if (this.starting.get(stopKey) === stop) this.starting.delete(stopKey)
      }

      // Nothing was handed to the machine, so the owner keeps the turn it was counted as: the
      // message they get asks them to send it again, and that must not cost a second one.
      if (!dispatched) await this.deps.refund().catch(() => undefined)
    }
  }

  /** Ends the turn being started, if it is the one with this key. */
  stop(stopKey: string): void {
    this.starting.get(stopKey)?.abort(new Error(STOPPED))
  }

  /** Ends any turn being started: the account was turned off or its runner removed. */
  cancel(): void {
    for (const stop of this.starting.values()) stop.abort(new Error(STOPPED))
  }

  /** Drops the machine's claim: its runner is no longer paired, so no turn of its can be live. */
  forget(): Promise<void> {
    return new PilotReservation(this.deps.storage, this.pilot.runnerId).forget()
  }

  /** Waits for a hello that arrived after the wake, not one from before the machine slept. */
  private async waitReady(since: number, signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      if (this.deps.ready(this.pilot.runnerId, since)) return

      await this.deps.wait(RECONNECT_POLL_MS, signal)
    }

    signal.throwIfAborted()
  }
}
