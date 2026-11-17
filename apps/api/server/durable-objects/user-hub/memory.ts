import { type Bot } from "@vex/core/bots/schema"
import type { BotUserMemoryInput, RestoreMemoryInput } from "@vex/core/memory/history-schema"
import { type MemoryAuthor, type MemoryRevision } from "@vex/core/memory/history-schema"
import type { SetUserMemoryInput, WriteUserMemoryInput } from "@vex/core/memory/schema"
import { USER_MEMORY_FILE } from "@vex/core/tools/builtin-catalog"
import {
  botAuthor,
  memoryRevisions,
  recordMemoryRevision,
  restoreTarget,
  USER_AUTHOR,
} from "@vex/server/memory/history"
import type { Agent } from "agents"

/** Capabilities used by the memory workflows; SQL and storage must share the hub database. */
export interface UserHubMemoryDependencies {
  storage: DurableObjectStorage
  sql: Agent<Env>["sql"]
  getBot: (botId: number) => Bot | null
}

/** Owns the user hub’s memory workflows without depending on its transport facade. */
export class UserHubMemory {
  constructor(private readonly dependencies: UserHubMemoryDependencies) {}

  /** USER.md: what every bot of this user knows about them. Empty until written. */
  getUserMemory() {
    const [row] = this.dependencies.sql<{ body: string; updated_at: number }>`
      SELECT body, updated_at FROM user_memory WHERE path = ${USER_MEMORY_FILE}`

    return { body: row?.body ?? "", updatedAt: row?.updated_at ?? null }
  }

  /** Replaces USER.md as the user (Settings). */
  setUserMemory(input: SetUserMemoryInput): void {
    const { body } = input

    this.saveUserMemory(body, USER_AUTHOR)
  }

  /**
   * DO RPC from a BotAgent's `user_memory_write` (after the user allowed it): replaces USER.md, with
   * the bot and its turn in the history, so a bot's change never reads as the user's.
   */
  botWriteUserMemory(input: BotUserMemoryInput): void {
    const { body, ...source } = input

    if (!this.dependencies.getBot(source.botId)) throw new Error("This bot no longer exists.")

    this.saveUserMemory(body, botAuthor(source))
  }

  /** USER.md's history: every version, who wrote it and from which chat; newest first. */
  userMemoryHistory(): MemoryRevision[] {
    return memoryRevisions(this.dependencies.storage, USER_MEMORY_FILE)
  }

  /** Restores a version of USER.md as a new one, unless it changed since the history was read. */
  restoreUserMemory(input: RestoreMemoryInput): void {
    const { id, expectedRevision } = input

    this.dependencies.storage.transactionSync(() => {
      const target = restoreTarget(this.dependencies.storage, id, expectedRevision)

      if (target.path !== USER_MEMORY_FILE) throw new Error("That version is not of USER.md.")

      this.saveUserMemory(target.body ?? "", { ...USER_AUTHOR, restoredFrom: id })
    })
  }

  /** Writes USER.md and records the change in its history, in one transaction. */
  private saveUserMemory(body: string, author: MemoryAuthor): void {
    this.dependencies.storage.transactionSync(() => {
      const now = Date.now()
      const before = this.getUserMemory()

      recordMemoryRevision(
        this.dependencies.storage,
        USER_MEMORY_FILE,
        before.updatedAt === null ? null : before.body,
        body,
        now,
        author,
      )
      this.dependencies.sql`INSERT INTO user_memory (path, body, updated_at)
        VALUES (${USER_MEMORY_FILE}, ${body}, ${now})
        ON CONFLICT (path) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at`
    })
  }

  /**
   * Compare-and-set save of USER.md: writes only if it is still the version the editor loaded,
   * otherwise returns the newer copy. Read and write run in one synchronous DO turn, so no bot
   * write can land between them.
   */
  writeUserMemory(input: WriteUserMemoryInput) {
    const { body, expectedUpdatedAt } = input
    const current = this.getUserMemory()

    if (current.updatedAt !== expectedUpdatedAt) return { saved: false, memory: current }

    this.setUserMemory({ body })

    return { saved: true, memory: this.getUserMemory() }
  }
}
