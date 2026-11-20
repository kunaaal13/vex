import { type Bot } from "@vex/core/bots/schema"
import { DESK_DECISION_CLIENT_PREFIX, deskRunText } from "@vex/core/desk/desk"
import type {
  ActOnDeskCardInput,
  BotDeskPostInput,
  DeskRunInput,
  UpdateDeskCardInput,
} from "@vex/core/desk/schema"
import { type DeskCard, type DeskMessage } from "@vex/core/desk/schema"
import type { PushNotice } from "@vex/core/notify/push-messages"
import { deskNotice } from "@vex/core/notify/push-messages"
import { sha256Text } from "@vex/core/utils/hash"
import {
  dismissDeskCard,
  getDeskCard,
  listDeskCards,
  markActed,
  nextSnoozeEnd,
  postDeskCard,
  reopenDeskCard,
  setActedTurn,
  snoozeDeskCard,
} from "@vex/server/desk/store"

interface HubDeskHost {
  storage: DurableObjectStorage
  listBots(): Bot[]
  deskRun(botId: number, input: DeskRunInput): Promise<{ turnId: number | null }>
  queueNotice(notice: PushNotice): void
  kickNotifications(): void
  broadcast(message: string): void
  schedule(when: Date, callback: "wakeDesk"): Promise<void>
}

/** UserHub Desk workflows; the Durable Object retains the RPC facade. */
export class HubDesk {
  constructor(private readonly host: HubDeskHost) {}

  /** Every open or snoozed Desk card, then the newest closed ones. */
  desk(): DeskCard[] {
    return listDeskCards(this.host.storage)
  }

  /**
   * DO RPC from a BotAgent's `desk_post` (after its rules): stores the card, pushes it when it
   * offers actions, and tells every page. Returns the tool's output for the model.
   */
  async botDeskPost(input: BotDeskPostInput): Promise<{ ok: boolean; output: string }> {
    const post = input
    const bot = this.host.listBots().find((candidate) => candidate.id === post.botId)

    if (!bot) return { ok: false, output: "This bot no longer exists." }

    const result = postDeskCard(this.host.storage, post, Date.now())

    if (result.status === "capped") {
      return {
        ok: false,
        output:
          "You have posted the most cards allowed for today. Keep only what matters most: say it in your reply instead.",
      }
    }

    if (result.status === "posted") {
      if (result.card.actions.length > 0 && !bot.muted) {
        this.host.queueNotice(deskNotice(bot, result.card))
        this.host.kickNotifications()
      }

      this.broadcastDesk()
    }

    return { ok: true, output: `Posted "${result.card.title}" to the user's Desk (their Inbox).` }
  }

  /**
   * The user tapped a card's action: closes the card once, then starts the action as a turn in
   * the card's chat, allowing the action's tool once there. Reopens the card if the bot fails.
   */
  async actOnDeskCard(
    input: ActOnDeskCardInput,
  ): Promise<{ botId: number; threadId: number; turnId: number | null }> {
    const { cardId, actionId } = input
    const card = getDeskCard(this.host.storage, cardId)
    const action = card?.actions.find((candidate) => candidate.id === actionId)

    if (!card || !action) throw new Error("This card or action no longer exists.")

    if (!markActed(this.host.storage, cardId, actionId, Date.now())) {
      throw new Error("This card was already handled.")
    }

    this.broadcastDesk()

    const decision = Boolean(action.decision)

    try {
      // A retry of the same choice finds any follow-up already accepted by the bot.
      const clientId = decision
        ? DESK_DECISION_CLIENT_PREFIX +
          (await sha256Text(JSON.stringify([cardId, actionId]))).slice(0, 48)
        : `desk-${crypto.randomUUID()}`
      const { turnId } = await this.host.deskRun(card.botId, {
        threadId: card.threadId,
        text: deskRunText(card, action),
        clientId,
        decision,
        tool: decision ? null : (action.tool ?? null),
      })

      if (turnId !== null) setActedTurn(this.host.storage, cardId, turnId)

      this.broadcastDesk()

      return { botId: card.botId, threadId: card.threadId, turnId }
    } catch (cause) {
      reopenDeskCard(this.host.storage, cardId)
      this.broadcastDesk()

      throw cause
    }
  }

  /** Dismisses a card, or snoozes it (the hub wakes at the snooze's end to show it again). */
  async updateDeskCard(input: UpdateDeskCardInput): Promise<void> {
    const update = input

    if (update.type === "dismiss") dismissDeskCard(this.host.storage, update.cardId, Date.now())
    else snoozeDeskCard(this.host.storage, update.cardId, update.until)

    const wakeAt = nextSnoozeEnd(this.host.storage, Date.now())

    if (wakeAt !== null) await this.host.schedule(new Date(wakeAt), "wakeDesk")

    this.broadcastDesk()
  }

  /** Scheduled at a snooze's end: pages show the card again. */
  wakeDesk(): void {
    this.broadcastDesk()
  }

  public broadcastDesk(): void {
    const message: DeskMessage = { type: "desk", cards: listDeskCards(this.host.storage) }

    this.host.broadcast(JSON.stringify(message))
  }
}
