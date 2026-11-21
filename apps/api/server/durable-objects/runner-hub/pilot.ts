import type { RunnerTurn } from "@vex/core/protocol/runner"
import { errorMessage } from "@vex/core/utils/errors"
import type { AcpBridge, AcpTurnResult } from "@vex/engines/acp-client"

import { LEASE_MS, PILOT_CAPABILITIES, type PilotMachine } from "./instabox"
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

/** A successful pilot turn or confirmation that a refused turn never reached the runner. */
export type PilotTurnResult = AcpTurnResult | { kind: "undelivered-pilot"; message: string }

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
  async run(turn: RunnerTurn, bridge: AcpBridge, stopKey: string): Promise<PilotTurnResult> {
    const { runnerId } = this.pilot

    const stop = new AbortController()
    const patience = AbortSignal.timeout(this.patienceMs)
    const signal = AbortSignal.any([stop.signal, patience])
    const leaseId = crypto.randomUUID()
    const reservation = new PilotReservation(this.deps.storage, runnerId)
    const claimedAt = this.deps.now()
    // The claim covers the whole wake plus the lease it is about to buy: until then, nothing else.
    const leaseMs = this.pilot.leaseMs ?? LEASE_MS
    const held = claimedAt + this.patienceMs + leaseMs + RESERVATION_GRACE_MS

    let claimed = false
    let leaseAttempted = false
    let relaying = false
    let dispatched = false
    // True from the moment a `turn.start` is sent until the runner says how the turn ended: a turn
    // in this state may still be running on the machine, so its claim has to outlive this call.
    let inFlight = false
    // Set once this call is done with the claim: a delivery that settles later frees it itself.
    let returned = false

    try {
      if (!this.deps.paired(runnerId)) throw new Error(UNPAIRED)

      const supported = PILOT_CAPABILITIES.every((capability) =>
        this.deps.capable(runnerId, capability),
      )

      if (!supported) throw new Error(OUTDATED)

      if (this.starting.has(stopKey)) throw new Error(BUSY)

      // A stop that lands during the claim must reach this turn.
      this.starting.set(stopKey, stop)
      claimed = await reservation.claim(leaseId, held, claimedAt)

      if (!claimed) throw new Error(BUSY)

      signal.throwIfAborted()
      const disabled = await this.deps.disabled()

      if (disabled) throw new Error("Account disabled")

      signal.throwIfAborted()
      await this.pilot.checkLimits(signal)
      signal.throwIfAborted()

      const since = this.deps.now()

      // Before the call, not after: a wake whose answer was lost still bought a lease.
      leaseAttempted = true

      const expiresAt = await this.pilot.wake(leaseId, signal)

      const extended = await reservation.extend(leaseId, expiresAt + RESERVATION_GRACE_MS)

      signal.throwIfAborted()

      if (!extended) throw new Error(BUSY)

      await this.waitReady(since, signal)

      if (await this.deps.disabled()) throw new Error("Account disabled")

      signal.throwIfAborted()

      if (!this.deps.ready(runnerId, since)) {
        throw new Error("The InstaBox runner disconnected before the turn started. Try again.")
      }

      relaying = true

      return await this.deps.run(runnerId, turn, bridge, stopKey, {
        expiresAt,
        deliveryChanged: (confirmed) => {
          if (!confirmed) dispatched = true

          inFlight = !confirmed

          // The runner showed the turn is gone after the hub had already given up on it.
          if (confirmed && returned && claimed) {
            void reservation.release(leaseId).catch(() => undefined)
          }
        },
      })
    } catch (cause) {
      if (!relaying && patience.aborted && !stop.signal.aborted) {
        return {
          kind: "undelivered-pilot",
          message: leaseAttempted ? START_TIMEOUT : PREPARE_TIMEOUT,
        }
      }

      if (!dispatched) {
        return { kind: "undelivered-pilot", message: errorMessage(cause, "InstaBox did not start") }
      }

      throw cause
    } finally {
      returned = true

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

  /**
   * The runner said hello holding no turns, and the hub relays none to it: nothing can be running
   * there, so a claim left by a hub that was evicted mid-turn is dropped instead of waiting it out.
   */
  async idle(): Promise<void> {
    if (this.starting.size > 0) return

    await this.forget()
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
