import { isNull } from "@vex/core/utils/guards"
import { z } from "zod"

/**
 * How long a cloud computer outlives the paid access that bought it. A lapsed card or a paused
 * subscription gets two weeks to come back before the machine and its files are deleted.
 */
export const MANAGED_ACCESS_GRACE_MS = 14 * 86_400_000

/** How often a hub with a cloud computer checks that its access is still paid. */
export const MANAGED_ACCESS_CHECK_MS = 86_400_000

/** How soon a check that could not get an answer (D1, Whop, InstaBox) tries again. */
const RETRY_MS = 60 * 60_000

const LAPSED_KEY = "managed-access-lapsed-at"
const NEXT_KEY = "managed-access-next-check"
const RETIRED_KEY = "managed-identity-deleted"

/** The few storage calls the reaper makes; a Durable Object's storage provides them. */
interface ReaperStorage {
  get(key: string): Promise<unknown>
  put(key: string, value: number | boolean): Promise<void>
  delete(keys: string[]): Promise<number>
}

/** What the reaper reads and does, so the grace logic is testable without a Durable Object. */
export interface ManagedReaperDeps {
  readonly storage: ReaperStorage
  /** Whether the account has a cloud computer that is not removed yet. */
  hasComputer(): boolean
  /** Whether the account still pays for it, or null if billing cannot confirm. */
  access(): Promise<boolean | null>
  /** Deletes the machine and clears the bots that used it. */
  remove(): Promise<void>
  now(): number
}

/**
 * Deletes a cloud computer whose paid access lapsed and stayed lapsed for the grace period, or
 * whose account's identity was deleted. Anything it cannot confirm leaves the machine alone.
 */
export class ManagedReaper {
  constructor(private readonly deps: ManagedReaperDeps) {}

  /** When the next check is due, or null when none is scheduled. */
  async due(): Promise<number | null> {
    const next = z.int().safeParse(await this.deps.storage.get(NEXT_KEY))

    return next.success ? next.data : null
  }

  /** Asks for a check no later than `at`. */
  async schedule(at: number): Promise<void> {
    const due = await this.due()

    if (isNull(due) || at < due) await this.deps.storage.put(NEXT_KEY, at)
  }

  /** The account's identity is gone: the next check removes the machine without waiting. */
  async retire(): Promise<void> {
    await this.deps.storage.put(RETIRED_KEY, true)
    await this.deps.storage.put(NEXT_KEY, this.deps.now())
  }

  /** Runs the check if it is due. Returns when to check next, or null when there is nothing to watch. */
  async check(): Promise<number | null> {
    const now = this.deps.now()
    const due = await this.due()

    if (!isNull(due) && due > now) return due

    const next = await this.decide(now)

    if (isNull(next)) await this.deps.storage.delete([NEXT_KEY])
    else await this.deps.storage.put(NEXT_KEY, next)

    return next
  }

  private async decide(now: number): Promise<number | null> {
    if (!this.deps.hasComputer()) {
      await this.deps.storage.delete([LAPSED_KEY, RETIRED_KEY])

      return null
    }

    // A deleted identity is not a payment question: the machine goes without a grace period.
    const retired = (await this.deps.storage.get(RETIRED_KEY)) === true

    if (retired) return this.remove(now)

    const paid = await this.deps.access().catch(() => null)

    if (isNull(paid)) return now + RETRY_MS

    if (paid) {
      await this.deps.storage.delete([LAPSED_KEY])

      return now + MANAGED_ACCESS_CHECK_MS
    }

    const stored = z.int().safeParse(await this.deps.storage.get(LAPSED_KEY))
    const lapsedAt = stored.success ? stored.data : now

    if (!stored.success) await this.deps.storage.put(LAPSED_KEY, lapsedAt)

    const removeAt = lapsedAt + MANAGED_ACCESS_GRACE_MS

    if (now < removeAt) return Math.min(removeAt, now + MANAGED_ACCESS_CHECK_MS)

    return this.remove(now)
  }

  private async remove(now: number): Promise<number | null> {
    const removed = await this.deps
      .remove()
      .then(() => true)
      .catch(() => false)

    if (!removed) {
      console.warn("Could not remove a lapsed cloud computer. Retrying later.")

      return now + RETRY_MS
    }

    await this.deps.storage.delete([LAPSED_KEY, RETIRED_KEY])

    return null
  }
}
