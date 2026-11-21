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
  defer(callback: () => void, ms: number): () => void
}

const INBOX_READ_TIMEOUT_MS = 5_000

/** Callers share this slot's completion, which can precede the bot RPC's answer. */
interface LoadingInbox {
  status: "loading"
  done: Promise<void>
  finish(): void
}

/**
 * What the hub holds of one bot's inbox. A bot with no entry was never asked; `failed` is asked
 * again on the next read. A timed-out read can still answer until something replaces its slot.
 */
type BotInbox =
  | LoadingInbox
  | { status: "loaded"; items: InboxItem[] }
  | { status: "failed"; timedOut?: LoadingInbox }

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
    await Promise.all([...this.pruneInboxRoster()].flatMap((botId) => this.loadInbox(botId)))
  }

  /** The read to wait on for one bot: none once loaded, the one under way, or a new one. */
  private loadInbox(botId: number): Promise<void>[] {
    const current = this.inboxes.get(botId)

    if (current?.status === "loaded") return []

    if (current?.status === "loading") return [current.done]

    let finish!: () => void
    const done = new Promise<void>((resolve) => {
      finish = resolve
    })
    const loading: LoadingInbox = { status: "loading", done, finish }

    this.inboxes.set(botId, loading)
    const cancelTimer = this.host.defer(() => {
      if (this.inboxes.get(botId) === loading) {
        this.replaceInbox(botId, { status: "failed", timedOut: loading })
      }
    }, INBOX_READ_TIMEOUT_MS)

    void done.then(cancelTimer)
    void this.readInbox(botId, loading)

    return [done]
  }

  /** Starts the bot read without making waiters depend on the RPC settling. */
  private async readInbox(botId: number, loading: LoadingInbox): Promise<void> {
    let items: InboxItem[] | null

    try {
      items = await this.host.inboxItems(botId)
    } catch {
      items = null
    }

    this.finishInboxRead(botId, loading, items)
  }

  private finishInboxRead(botId: number, loading: LoadingInbox, items: InboxItem[] | null): void {
    const current = this.inboxes.get(botId)
    const late = current?.status === "failed" && current.timedOut === loading

    if (current !== loading && !late) return

    this.replaceInbox(botId, items ? { status: "loaded", items } : { status: "failed" })

    if (late && items) {
      try {
        this.broadcastInbox()
      } catch {
        console.warn("Could not broadcast the updated inbox")
      }
    }
  }

  private replaceInbox(botId: number, next: BotInbox | null): void {
    const previous = this.inboxes.get(botId)

    if (next) this.inboxes.set(botId, next)
    else this.inboxes.delete(botId)

    if (previous?.status === "loading") previous.finish()
  }

  /** Release removed slots whenever a load or a view observes the authoritative roster. */
  private pruneInboxRoster(): Set<number> {
    const known = new Set(this.host.listBots().map((bot) => bot.id))

    for (const id of this.inboxes.keys()) if (!known.has(id)) this.replaceInbox(id, null)

    for (const [key, held] of this.heldWork) {
      if (!known.has(held.item.botId)) this.heldWork.delete(key)
    }

    return known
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

    this.replaceInbox(botId, { status: "loaded", items })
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
    const [row] = this.host.sql`SELECT * FROM inbox_threads
      WHERE bot_id = ${botId} AND thread_id = ${threadId}`
    const previous = row ? toInboxThreadState(InboxThreadRow.parse(row)) : null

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
    if (state) {
      this.host.sql`INSERT INTO inbox_threads
        (bot_id, thread_id, pinned_at, snoozed_at, snoozed_until, done_at)
        VALUES (${botId}, ${threadId}, ${state.pinnedAt}, ${state.snoozedAt},
          ${state.snoozedUntil}, ${state.doneAt})
        ON CONFLICT (bot_id, thread_id) DO UPDATE SET pinned_at = excluded.pinned_at,
          snoozed_at = excluded.snoozed_at, snoozed_until = excluded.snoozed_until,
          done_at = excluded.done_at`
    } else {
      this.host.sql`DELETE FROM inbox_threads WHERE bot_id = ${botId} AND thread_id = ${threadId}`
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

    this.pruneInboxRoster()

    for (const [key, held] of this.heldWork) if (held.until <= now) this.heldWork.delete(key)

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
