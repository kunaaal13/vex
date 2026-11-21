import { type Bot } from "@vex/core/bots/schema"
import { needsYou } from "@vex/core/inbox/inbox"
import {
  applyInboxStates,
  endedWork,
  inboxThreadKey,
  nextInboxThreadState,
  WORKING_GRACE_MS,
  withHeldWork,
  wokenThreads,
} from "@vex/core/inbox/lifecycle"
import type { RestoreInboxThreadInput, UpdateInboxThreadInput } from "@vex/core/inbox/schema"
import {
  type InboxEntry,
  type InboxItem,
  type InboxMessage,
  type InboxThreadState,
} from "@vex/core/inbox/schema"
import { type SetupChangedMessage } from "@vex/core/protocol/hub-socket"
import { InboxThreadRow, toInboxThreadState } from "@vex/server/database/user-hub"
import type { Agent } from "agents"

interface HubInboxHost {
  storage: DurableObjectStorage
  sql: Agent<Env>["sql"]
  listBots(): Bot[]
  inboxItems(botId: number): Promise<InboxItem[]>
  broadcast(message: string): void
  schedule(when: Date, callback: "wakeInbox"): Promise<void>
  now(): number
  defer(callback: () => void, ms: number): void
}

/** A read of one bot's items that has not answered yet; callers waiting on that bot share it. */
interface LoadingInbox {
  status: "loading"
  read: Promise<void>
}

/**
 * What the hub holds of one bot's inbox. A bot with no entry was never asked; `failed` is asked
 * again on the next read, so an empty list always means the bot reported nothing.
 */
type BotInbox = LoadingInbox | { status: "loaded"; items: InboxItem[] } | { status: "failed" }

/** UserHub Inbox workflows; the Durable Object retains the RPC facade. */
export class HubInbox {
  /** Latest bot reports and working rows retained briefly after completion; never durable. */
  private readonly inboxes = new Map<number, BotInbox>()
  private readonly heldWork = new Map<string, { item: InboxItem; until: number }>()

  constructor(private readonly host: HubInboxHost) {}

  /**
   * Everything across the user's bots that needs them, is running, or finished unseen, as the
   * user left it (pinned, snoozed, done). Bots push their part on every change (`setBotInbox`);
   * a bot not heard from since this hub started is asked until one read succeeds.
   */
  async inbox(): Promise<InboxEntry[]> {
    await this.loadInboxes()

    return this.inboxView()
  }

  /**
   * Asks every bot not heard from since this hub started, or whose last read failed, for its inbox
   * items, and waits for reads already under way.
   */
  private async loadInboxes(): Promise<void> {
    await Promise.all(this.host.listBots().flatMap((bot) => this.loadInbox(bot.id)))
  }

  /** The read to wait on for one bot: none once loaded, the one under way, or a new one. */
  private loadInbox(botId: number): Promise<void>[] {
    const current = this.inboxes.get(botId)

    if (current?.status === "loaded") return []

    if (current?.status === "loading") return [current.read]

    const loading: LoadingInbox = { status: "loading", read: Promise.resolve() }

    this.inboxes.set(botId, loading)
    loading.read = this.readInbox(botId, loading)

    return [loading.read]
  }

  /** Asks one bot for its inbox items and keeps the answer, unless a push came in meanwhile. */
  private async readInbox(botId: number, loading: LoadingInbox): Promise<void> {
    const items = await this.host.inboxItems(botId).catch(() => null)

    // A push or roster removal can replace or discard this read while it is out.
    if (this.inboxes.get(botId) !== loading) return

    this.inboxes.set(botId, items ? { status: "loaded", items } : { status: "failed" })
  }

  /** The items a bot last reported; none while unknown, loading or failed. */
  private itemsOf(botId: number): InboxItem[] {
    const current = this.inboxes.get(botId)

    return current?.status === "loaded" ? current.items : []
  }

  /** The setup changed outside the browser (Vector): every open page refetches it. DO RPC only. */
  announceSetupChange(): void {
    const message: SetupChangedMessage = { type: "setup-changed" }

    this.host.broadcast(JSON.stringify(message))
  }

  /**
   * A bot's inbox changed (DO RPC from its BotAgent): store it and tell every open page. A chat
   * that just stopped working keeps its working item for `WORKING_GRACE_MS`.
   */
  setBotInbox(botId: number, items: InboxItem[]): void {
    const now = this.host.now()
    const ended = endedWork(this.itemsOf(botId), items)

    // New active work supersedes a hold, even after that newer item clears.
    for (const item of items) {
      if (item.kind === "working" || needsYou(item.kind)) {
        this.heldWork.delete(inboxThreadKey(item.botId, item.threadId))
      }
    }

    for (const item of ended)
      this.heldWork.set(inboxThreadKey(item.botId, item.threadId), {
        item,
        until: now + WORKING_GRACE_MS,
      })

    this.inboxes.set(botId, { status: "loaded", items })
    this.broadcastInbox()

    // Once the grace runs out, the held rows give way to what the bot reported.
    if (ended.length > 0) this.host.defer(() => this.broadcastInbox(), WORKING_GRACE_MS + 50)
  }

  /**
   * Pins, unpins, snoozes or marks done one chat in the inbox, and returns its state before, so
   * the browser can undo with `restoreInboxThread`.
   */
  async updateInboxThread(input: UpdateInboxThreadInput): Promise<InboxThreadState | null> {
    const { botId, threadId, action } = input
    const previous = this.inboxThreadStates().get(inboxThreadKey(botId, threadId)) ?? null

    await this.writeInboxThread(
      botId,
      threadId,
      nextInboxThreadState(previous, action, this.host.now()),
    )

    return previous
  }

  /** Puts one chat's inbox state back exactly as given (Undo); null clears it. */
  async restoreInboxThread(input: RestoreInboxThreadInput): Promise<void> {
    const { botId, threadId, state } = input

    await this.writeInboxThread(botId, threadId, state)
  }

  /** A snooze ran out (scheduled by `writeInboxThread`): show those chats again. */
  async wakeInbox(): Promise<void> {
    this.host.sql`UPDATE inbox_threads SET snoozed_at = NULL, snoozed_until = NULL
      WHERE snoozed_until <= ${this.host.now()}`
    this.host.sql`DELETE FROM inbox_threads WHERE pinned_at IS NULL AND snoozed_until IS NULL
      AND done_at IS NULL`

    await this.loadInboxes()
    this.broadcastInbox()
  }

  /** Saves one chat's inbox state (null deletes it), plans its snooze's wake, and tells every page. */
  private async writeInboxThread(
    botId: number,
    threadId: number,
    state: InboxThreadState | null,
  ): Promise<void> {
    this.host.sql`DELETE FROM inbox_threads WHERE bot_id = ${botId} AND thread_id = ${threadId}`

    if (state) {
      this.host.sql`INSERT INTO inbox_threads
        (bot_id, thread_id, pinned_at, snoozed_at, snoozed_until, done_at)
        VALUES (${botId}, ${threadId}, ${state.pinnedAt}, ${state.snoozedAt},
          ${state.snoozedUntil}, ${state.doneAt})`
    }

    const wakeAt = state?.snoozedUntil ?? 0

    if (wakeAt > this.host.now()) await this.host.schedule(new Date(wakeAt), "wakeInbox")

    this.broadcastInbox()
  }

  /** Every chat's inbox state, by `inboxThreadKey`. */
  private inboxThreadStates(): Map<string, InboxThreadState> {
    return new Map(
      InboxThreadRow.array()
        .parse(this.host.sql`SELECT * FROM inbox_threads`)
        .map((row) => [inboxThreadKey(row.bot_id, row.thread_id), toInboxThreadState(row)]),
    )
  }

  /**
   * The inbox as shown, from what the bots last pushed: held working items, then the user's pins,
   * snoozes and done marks. A snoozed chat that newly needs the user loses its snooze for good.
   */
  private inboxView(): InboxEntry[] {
    const now = this.host.now()
    const known = new Set(this.host.listBots().map((bot) => bot.id))

    for (const id of this.inboxes.keys()) if (!known.has(id)) this.inboxes.delete(id)

    for (const [key, held] of this.heldWork) {
      if (held.until <= now || !known.has(held.item.botId)) this.heldWork.delete(key)
    }

    const reported = [...this.inboxes.keys()].flatMap((id) => this.itemsOf(id))
    const items = withHeldWork(
      reported,
      [...this.heldWork.values()].map((held) => held.item),
    )

    const states = this.inboxThreadStates()

    for (const { botId, threadId } of wokenThreads(items, states, now))
      this.host.sql`UPDATE inbox_threads SET snoozed_at = NULL, snoozed_until = NULL
        WHERE bot_id = ${botId} AND thread_id = ${threadId}`

    return applyInboxStates(items, states, now)
  }

  /** Tells every open page the whole inbox as shown. */
  private broadcastInbox(): void {
    const message: InboxMessage = { type: "inbox", items: this.inboxView() }

    this.host.broadcast(JSON.stringify(message))
  }
}
