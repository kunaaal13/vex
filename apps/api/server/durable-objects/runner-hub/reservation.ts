import { z } from "zod"

/**
 * How long a claim outlives the lease it was made for before another turn may take the machine.
 * A hub that died mid-turn cannot clear its own claim, and the runner's own stop happens at the
 * lease's end, so this is the margin in which the old job is provably gone.
 */
export const RESERVATION_GRACE_MS = 60_000

const Reservation = z.object({ leaseId: z.string(), expiresAt: z.int() })

/**
 * The one turn a pilot machine may be running, kept in the hub's durable storage as a claim that
 * expires on its own: a hub that is evicted, restarted or killed mid-turn cannot strand the
 * machine, and the next turn after the term simply takes it over.
 */
export class PilotReservation {
  constructor(
    private readonly storage: Pick<DurableObjectStorage, "get" | "put" | "delete" | "transaction">,
    private readonly runnerId: string,
  ) {}

  private get key(): string {
    return `instabox-turn:${this.runnerId}`
  }

  /** Claims the machine for `leaseId` until `expiresAt`, unless a live claim already holds it. */
  claim(leaseId: string, expiresAt: number, now: number): Promise<boolean> {
    return this.storage.transaction(async (txn) => {
      const held = Reservation.safeParse(await txn.get(this.key))

      if (held.success && held.data.expiresAt > now) return false

      await txn.put(this.key, { leaseId, expiresAt })

      return true
    })
  }

  /** Moves the claim's end to the lease InstaBox confirmed, for the turn that holds it. */
  async extend(leaseId: string, expiresAt: number): Promise<void> {
    await this.storage.transaction(async (txn) => {
      const held = Reservation.safeParse(await txn.get(this.key))

      if (!held.success || held.data.leaseId !== leaseId) return

      await txn.put(this.key, { leaseId, expiresAt })
    })
  }

  /** Drops the claim this turn made, leaving a claim that is not its own alone. */
  async release(leaseId: string): Promise<void> {
    await this.storage.transaction(async (txn) => {
      const held = Reservation.safeParse(await txn.get(this.key))

      if (held.success && held.data.leaseId !== leaseId) return

      await txn.delete(this.key)
    })
  }

  /** Drops any claim: a runner that is gone cannot still be running a turn. */
  async forget(): Promise<void> {
    await this.storage.delete(this.key)
  }
}
