import { attachmentIdOfKey } from "@vex/core/attachments/sweep"
import { botAgentName, roomAgentName } from "@vex/core/auth/access"
import type { RenameRunnerInput, RunnerIdInput } from "@vex/core/protocol/runner"
import { type RunnerSummary } from "@vex/core/protocol/runner"
import type { SetPersonLimitInput } from "@vex/core/usage/schema"
import { type Person } from "@vex/core/usage/schema"
import { isUndefined } from "@vex/core/utils/guards"
import { orphanUploadKeys } from "@vex/server/attachments/cleanup"
import { roleOf } from "@vex/server/auth/accounts"
import { mintPairToken } from "@vex/server/auth/pair-token"
import { pruneCommitmentCommands } from "@vex/server/commitments/store"
import { accountUsageDatabase } from "@vex/server/database/account-usage-routing"
import { pruneNotices } from "@vex/server/notify/outbox"
import { listPeople, setLimit } from "@vex/server/usage/monthly-turns"
import { type Agent, type Connection, getAgentByName } from "agents"

import { closeSessionSockets } from "../../transport/agent-sockets"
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
  private sweeping = false

  constructor(private readonly deps: AccountCapabilities) {}

  /** Pins ids until admission finishes; interrupted pins remain, with at most 32 per id. */
  pinAttachments(token: string, ids: string[]): void {
    this.deps.storage.transactionSync(() => {
      for (const id of new Set(ids)) {
        const deleting = this.deps.storage.sql
          .exec("SELECT 1 FROM attachment_deletions WHERE attachment_id = ?", id)
          .toArray()
        const count = this.deps.storage.sql
          .exec<{ n: number }>(
            "SELECT COUNT(*) AS n FROM attachment_leases WHERE attachment_id = ?",
            id,
          )
          .one().n

        if (deleting.length || count >= 32)
          throw new Error("That file is temporarily unavailable. Attach it again.")

        this.deps.storage.sql.exec(
          "INSERT INTO attachment_leases (token, attachment_id) VALUES (?, ?)",
          token,
          id,
        )
      }

      this.deps.storage.sql.exec("UPDATE attachment_generation SET value = value + 1 WHERE id = 1")
    })
  }

  /** Releases only this admission's pins; a repeated release is harmless. */
  releaseAttachments(token: string): void {
    this.deps.storage.transactionSync(() => {
      this.deps.storage.sql.exec("DELETE FROM attachment_leases WHERE token = ?", token)
      this.deps.storage.sql.exec("UPDATE attachment_generation SET value = value + 1 WHERE id = 1")
    })
  }

  /**
   * Closes the sockets for one ended credential, or closes every socket after account-wide events.
   * Running turns and runners continue.
   */
  async disconnectSessions(tokenHash?: string): Promise<void> {
    await this.deps.start()
    let localFailed = false

    try {
      closeAgentSessions(this.deps.getConnections(), tokenHash)
    } catch {
      localFailed = true
    }

    const children = await Promise.allSettled([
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

    if (localFailed || children.some((result) => result.status === "rejected")) {
      throw new Error("Could not close all agent sessions")
    }
  }

  /** Closes all open account sockets after the owner disables the account. */
  async disconnectAccount(): Promise<void> {
    await this.deps.start()
    let localFailed = false

    try {
      closeSessionSockets(this.deps.getConnections(), 1008, "Account disabled")
    } catch {
      localFailed = true
    }

    const bots = this.deps.listBots()
    const rooms = this.deps.listRooms()
    const closeRunners = async () =>
      this.deps.env.RUNNER_HUB.getByName(this.deps.name()).disconnectAccount()

    const children = await Promise.allSettled([
      closeRunners(),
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

    if (localFailed || children.some((result) => result.status === "rejected")) {
      throw new Error("Could not disconnect all account clients")
    }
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

  /**
   * Sets a person's monthly turn cap or turns them off. Owner and admins only; nobody turns
   * themselves or the owner off.
   */
  async setPersonLimit(input: SetPersonLimitInput): Promise<void> {
    const patch = input

    await this.requireAdmin()

    if (patch.userId === this.deps.name() && patch.disabled)
      throw new Error("You cannot turn yourself off")

    const targetRole = patch.disabled ? await roleOf(this.deps.env.DB, patch.userId) : null

    if (targetRole === "owner") throw new Error("The owner's account cannot be turned off")

    const limit: Parameters<typeof setLimit>[2] = {}

    if (!isUndefined(patch.turnsPerMonth)) limit.turnsPerMonth = patch.turnsPerMonth

    if (!isUndefined(patch.disabled)) limit.disabled = patch.disabled

    const usageDb = await accountUsageDatabase(this.deps.env, patch.userId)

    await this.requireAdmin()
    await setLimit(usageDb, patch.userId, limit)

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
    if (this.sweeping) return

    this.sweeping = true

    try {
      await this.sweepUnreferencedUploads()
    } finally {
      this.sweeping = false
    }
  }

  private async attachmentKeys(id: string): Promise<string[]> {
    const prefix = `u/${this.deps.name()}/attachments/${id}`
    const keys: string[] = []
    let cursor: string | undefined

    do {
      const options: R2ListOptions = { prefix }

      if (cursor) options.cursor = cursor

      const page = await this.deps.env.BLOBS.list(options)

      keys.push(
        ...page.objects.flatMap((object) =>
          object.key === prefix || object.key.startsWith(`${prefix}.`) ? [object.key] : [],
        ),
      )
      cursor = page.truncated ? page.cursor : undefined
    } while (cursor)

    return keys
  }

  private async sweepUnreferencedUploads(): Promise<void> {
    // The daily tick also retires old notification identities (60-day retention) and commitment
    // command results (30 days).
    pruneNotices(this.deps.storage, Date.now())
    pruneCommitmentCommands(this.deps.storage, Date.now())

    // A missing original and derivatives cannot be recreated under the upload's random id.
    const total = this.deps.storage.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM attachment_deletions")
      .one().n
    const offset = total ? (Math.floor(Date.now() / 86_400_000) * 50) % total : 0
    const uncertain = this.deps.storage.sql
      .exec<{ attachment_id: string }>(
        "SELECT attachment_id FROM attachment_deletions ORDER BY attachment_id LIMIT 50 OFFSET ?",
        offset,
      )
      .toArray()

    const retry: { id: string; keys: string[] }[] = []
    let retrySize = 0

    for (const { attachment_id: id } of uncertain) {
      const keys = await this.attachmentKeys(id)

      if (retrySize + keys.length > 1000) break

      retry.push({ id, keys })
      retrySize += keys.length
    }

    try {
      if (retrySize) await this.deps.env.BLOBS.delete(retry.flatMap((item) => item.keys))

      for (const { id } of retry) {
        const remaining = await this.attachmentKeys(id)

        if (!remaining.length)
          this.deps.storage.sql.exec("DELETE FROM attachment_deletions WHERE attachment_id = ?", id)
      }
    } catch {
      console.warn("Could not finish an interrupted attachment deletion.")
    }

    const generation = this.deps.storage.sql
      .exec<{ value: number }>("SELECT value FROM attachment_generation WHERE id = 1")
      .one().value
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

    const keys = await orphanUploadKeys(
      this.deps.env.BLOBS,
      this.deps.name(),
      new Set(ids.flat()),
      Date.now(),
    )

    const groups = new Map<string, string[]>()
    const pages: string[] = []
    const attachmentPrefix = `u/${this.deps.name()}/attachments/`

    for (const key of keys) {
      if (!key.startsWith(attachmentPrefix)) {
        pages.push(key)
        continue
      }

      const id = attachmentIdOfKey(key)
      const group = groups.get(id) ?? []

      group.push(key)
      groups.set(id, group)
    }

    const batches: [string, string[]][][] = []
    let batch: [string, string[]][] = []
    let size = 0

    for (const [id, group] of groups) {
      if (group.length > 1000) continue

      if (size + group.length > 1000) {
        batches.push(batch)
        batch = []
        size = 0
      }

      batch.push([id, group])
      size += group.length
    }

    if (batch.length) batches.push(batch)

    let removed = 0

    for (let start = 0; start < pages.length; start += 1000) {
      const page = pages.slice(start, start + 1000)

      await this.deps.env.BLOBS.delete(page)
      removed += page.length
    }

    for (const candidates of batches) {
      const reserved = this.deps.storage.transactionSync(() => {
        const current = this.deps.storage.sql
          .exec<{ value: number }>("SELECT value FROM attachment_generation WHERE id = 1")
          .one().value

        if (current !== generation) return []

        const selected: [string, string[]][] = []

        for (const [id, group] of candidates) {
          const held = this.deps.storage.sql
            .exec("SELECT 1 FROM attachment_leases WHERE attachment_id = ?", id)
            .toArray()
          const pending = this.deps.storage.sql
            .exec("SELECT 1 FROM attachment_deletions WHERE attachment_id = ?", id)
            .toArray()

          if (held.length || pending.length) continue

          this.deps.storage.sql.exec(
            "INSERT INTO attachment_deletions (attachment_id) VALUES (?)",
            id,
          )
          selected.push([id, group])
        }

        return selected
      })

      if (!reserved.length) continue

      const selectedKeys = reserved.flatMap(([, group]) => group)

      // On an ambiguous delete, retain the reservations until a later listing confirms absence.
      await this.deps.env.BLOBS.delete(selectedKeys)
      this.deps.storage.transactionSync(() => {
        for (const [id] of reserved) {
          this.deps.storage.sql.exec("DELETE FROM attachment_deletions WHERE attachment_id = ?", id)
        }
      })
      removed += selectedKeys.length
    }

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

  /** Renames a paired computer everywhere it is shown. */
  renameRunner(input: RenameRunnerInput): Promise<void> {
    return this.deps.env.RUNNER_HUB.getByName(this.deps.name()).renameRunner(
      input.runnerId,
      input.name,
    )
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
  async uninstallRunner(input: RunnerIdInput, requestId: string): Promise<string | null> {
    const { runnerId } = input

    const hub = this.deps.env.RUNNER_HUB.getByName(this.deps.name())
    const runners = await hub.listRunners()

    if (runners.some((runner) => runner.id === runnerId)) {
      const refusal = await hub.uninstallService(runnerId, requestId)

      if (refusal) return refusal
    }

    this.deps.sql`UPDATE bots SET runner_id = NULL WHERE runner_id = ${runnerId}`

    return null
  }
}
