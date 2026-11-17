import { accountSessionLive } from "@vex/server/auth/workos"

/** How long a positive answer is reused before the next message rechecks the account. */
const RECHECK_MS = 60_000

/**
 * Guards an agent's open sockets. A socket authenticated at upgrade, so without a recheck it would
 * outlive a session that expired, was revoked, or failed its last refresh. The answer is reused for
 * a minute per agent, so a chatty socket does not cost a D1 read per message.
 */
export class SessionGuard {
  private checkedAt = 0
  private live = true

  constructor(
    private readonly env: Env,
    private readonly userId: () => string | null,
  ) {}

  async alive(): Promise<boolean> {
    const userId = this.userId()

    if (!userId) return false

    if (Date.now() - this.checkedAt < RECHECK_MS) return this.live

    this.live = await accountSessionLive(this.env, userId)
    this.checkedAt = Date.now()

    return this.live
  }
}
