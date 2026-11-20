import { botAgentName, roomAgentName } from "@vex/core/auth/access"
import type { RunnerIdInput } from "@vex/core/protocol/runner"
import { type RunnerSummary } from "@vex/core/protocol/runner"
import type { SetPersonLimitInput } from "@vex/core/usage/schema"
import { type Person } from "@vex/core/usage/schema"
import { isUndefined } from "@vex/core/utils/guards"
import { deleteOrphanUploads } from "@vex/server/attachments/cleanup"
import { roleOf } from "@vex/server/auth/accounts"
import { mintPairToken } from "@vex/server/auth/pair-token"
import { pruneCommitmentCommands } from "@vex/server/commitments/store"
import { accountUsageDatabase } from "@vex/server/database/account-usage-routing"
import { pruneNotices } from "@vex/server/notify/outbox"
import { listPeople, setLimit } from "@vex/server/usage/monthly-turns"
import { type Agent, type Connection, getAgentByName } from "agents"

import { closeAgentSessions } from "../../transport/agents"

interface AccountCapabilities {
  env: Pick<
    Env,
    "DB" | "USER_HUB" | "RUNNER_HUB" | "BOT_AGENT" | "ROOM_AGENT" | "BLOBS" | "GATEWAY_SECRET"
  >
  name(): string
  storage: DurableObjectStorage
  sql: Agent<Env>["sql"]
  start(): Promise<void>
  getConnections(): Iterable<Connection>
  listBots(): { id: number }[]
  listRooms(): { id: number }[]
  getSchedules(): { callback: string }[]
  schedule(cron: string, callback: "sweepUploads"): Promise<{ id: string }>
}

const UPLOAD_SWEEP_CRON = "17 4 * * *"

/** Owns account administration, runner registration and orphan-upload cleanup. */
export class HubAccount {
  constructor(private readonly deps: AccountCapabilities) {}

  /**
   * Closes the sockets for one ended credential, or closes every socket after account-wide events.
   * Running turns and runners continue.
   */
  async disconnectSessions(tokenHash?: string): Promise<void> {
    await this.deps.start()

    closeAgentSessions(this.deps.getConnections(), tokenHash)

    await Promise.all([
      ...this.deps
        .listBots()
        .map(async (bot) =>
          (
            await getAgentByName(this.deps.env.BOT_AGENT, botAgentName(this.deps.name(), bot.id))
          ).disconnectSessions(tokenHash),
        ),
      ...this.deps
        .listRooms()
        .map(async (room) =>
          (
            await getAgentByName(this.deps.env.ROOM_AGENT, roomAgentName(this.deps.name(), room.id))
          ).disconnectSessions(tokenHash),
        ),
    ])
  }

  /** Closes all open account sockets after the owner disables the account. */
  async disconnectAccount(): Promise<void> {
    await this.deps.start()

    for (const connection of this.deps.getConnections()) connection.close(1008, "Account disabled")

    const bots = this.deps.listBots()
    const rooms = this.deps.listRooms()

    await Promise.all([
      this.deps.env.RUNNER_HUB.getByName(this.deps.name()).disconnectAccount(),
      ...bots.map(async (bot) => {
        const agent = await getAgentByName(
          this.deps.env.BOT_AGENT,
          botAgentName(this.deps.name(), bot.id),
        )

        await agent.disconnectAccount()
      }),
      ...rooms.map(async (room) => {
        const agent = await getAgentByName(
          this.deps.env.ROOM_AGENT,
          roomAgentName(this.deps.name(), room.id),
        )

        await agent.disconnectAccount()
      }),
    ])
  }
  /** Throws unless this hub's user is the owner or an admin of the instance. */
  private async requireAdmin(): Promise<void> {
    const role = await roleOf(this.deps.env.DB, this.deps.name())

    if (role !== "owner" && role !== "admin")
      throw new Error("Only the owner or an admin can do that")
  }

  /** Everyone on the instance, with this month's usage and limits. Owner and admins only. */
  async listPeople(): Promise<Person[]> {
    await this.requireAdmin()

    return listPeople(this.deps.env.DB, Date.now(), this.deps.env)
  }

  /** Sets a person's monthly turn cap or turns them off. Owner and admins only; never yourself. */
  async setPersonLimit(input: SetPersonLimitInput): Promise<void> {
    const patch = input

    await this.requireAdmin()

    if (patch.userId === this.deps.name() && patch.disabled)
      throw new Error("You cannot turn yourself off")

    const limit: Parameters<typeof setLimit>[2] = {}

    if (!isUndefined(patch.turnsPerMonth)) limit.turnsPerMonth = patch.turnsPerMonth

    if (!isUndefined(patch.disabled)) limit.disabled = patch.disabled

    await setLimit(await accountUsageDatabase(this.deps.env, patch.userId), patch.userId, limit)

    if (patch.disabled) {
      const hub = await getAgentByName(this.deps.env.USER_HUB, patch.userId)

      await hub.disconnectAccount()
    }
  }
  /** Once a day, at a quiet hour: delete uploads nothing refers to (see `sweepUploads`). */
  async scheduleUploadSweep(): Promise<void> {
    const planned = this.deps.getSchedules().some((task) => task.callback === "sweepUploads")

    if (!planned) await this.deps.schedule(UPLOAD_SWEEP_CRON, "sweepUploads")
  }

  /**
   * Deletes this user's uploads older than a day that no chat, queue or room names: files never
   * sent, and files of deleted bots and rooms. Every bot and room is asked first; if any of them
   * does not answer, the sweep throws and deletes nothing.
   */
  async sweepUploads(): Promise<void> {
    // The daily tick also retires old notification identities (60-day retention) and commitment
    // command results (30 days).
    pruneNotices(this.deps.storage, Date.now())
    pruneCommitmentCommands(this.deps.storage, Date.now())

    const ids = await Promise.all([
      ...this.deps
        .listBots()
        .map(async (bot) =>
          (
            await getAgentByName(this.deps.env.BOT_AGENT, botAgentName(this.deps.name(), bot.id))
          ).attachmentIds(),
        ),
      ...this.deps
        .listRooms()
        .map(async (room) =>
          (
            await getAgentByName(this.deps.env.ROOM_AGENT, roomAgentName(this.deps.name(), room.id))
          ).attachmentIds(),
        ),
    ])

    const removed = await deleteOrphanUploads(
      this.deps.env.BLOBS,
      this.deps.name(),
      new Set(ids.flat()),
      Date.now(),
    )

    if (removed > 0) console.log("deleted unreferenced uploads", { count: removed })
  }
  /**
   * A pairing token for `bun run runner pair <token>`: the user id (so the Worker can route it), a
   * one-time code that works for 10 minutes, and the signature that proves both are ours.
   */
  async createRunnerPairing(): Promise<{ pairToken: string; expiresAt: number }> {
    const { code, expiresAt } = await this.deps.env.RUNNER_HUB.getByName(
      this.deps.name(),
    ).createPairCode()
    const pairToken = await mintPairToken(this.deps.env.GATEWAY_SECRET, this.deps.name(), code)

    return { pairToken, expiresAt }
  }

  listRunners(): Promise<RunnerSummary[]> {
    return this.deps.env.RUNNER_HUB.getByName(this.deps.name()).listRunners()
  }

  /** Forgets a runner; its bots move back to the cloud sandbox. */
  async deleteRunner(input: RunnerIdInput): Promise<void> {
    const { runnerId } = input

    await this.deps.env.RUNNER_HUB.getByName(this.deps.name()).deleteRunner(runnerId)
    this.deps.sql`UPDATE bots SET runner_id = NULL WHERE runner_id = ${runnerId}`
  }

  /**
   * Asks a paired standalone runner to remove its login service. Its pairing and its bots' assignment
   * are cleared only after that exact machine confirms; a refusal or timeout changes nothing.
   */
  async uninstallRunner(input: RunnerIdInput): Promise<string | null> {
    const { runnerId } = input

    const hub = this.deps.env.RUNNER_HUB.getByName(this.deps.name())
    const runners = await hub.listRunners()

    if (runners.some((runner) => runner.id === runnerId)) {
      const refusal = await hub.uninstallService(runnerId)

      if (refusal) return refusal
    }

    this.deps.sql`UPDATE bots SET runner_id = NULL WHERE runner_id = ${runnerId}`

    return null
  }
}
