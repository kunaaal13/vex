import { BOT_PAUSED_NOTE } from "@vex/core/bots/schema"
import { type Bot } from "@vex/core/bots/schema"
import { checkRefusal } from "@vex/core/commitments/checks"
import { commitmentNoticeNeeded } from "@vex/core/commitments/lifecycle"
import { FinishCommitmentCheckInput } from "@vex/core/commitments/schema"
import type {
  BotCommitmentInput,
  ChangeCommitmentInput,
  CheckCommitmentNowInput,
  EditCommitmentInput,
  SetCommitmentChecksInput,
  SnoozeCommitmentInput,
} from "@vex/core/commitments/schema"
import {
  type Commitment,
  type CommitmentCheck,
  type CommitmentEvent,
  type CommitmentReport,
  type CommitmentsMessage,
} from "@vex/core/commitments/schema"
import type { PushNotice } from "@vex/core/notify/push-messages"
import { commitmentNotice } from "@vex/core/notify/push-messages"
import {
  checkHistory,
  claimCheck,
  dueChecks,
  finishCheck,
  nextCheckDue,
  editCommitment,
  setCommitmentChecks,
  skipCheck,
  snoozeCommitment,
} from "@vex/server/commitments/check-store"
import {
  commitmentHistory,
  createCommitment,
  findCommitment,
  getCommitment,
  listCommitments,
  updateCommitment,
} from "@vex/server/commitments/store"
import { type CommitmentCheckRow } from "@vex/server/database/user-hub"

interface HubCommitmentsHost {
  storage: DurableObjectStorage
  getBot(botId: number): Bot | null
  listBots(): Bot[]
  commitmentChat(
    botId: number,
    input: { commitmentId: string; title: string },
  ): Promise<{ threadId: number }>
  runCommitmentCheck(
    botId: number,
    input: { checkId: string; commitment: Commitment },
  ): Promise<{ report: CommitmentReport | null; threadId: number | null; running: boolean }>
  /** Synchronous persistence: called inside the commitment transaction. */
  queueNotice(notice: PushNotice): void
  kickNotifications(): void
  broadcast(message: string): void
  waitUntil(promise: Promise<void>): void
  schedule(when: Date, callback: "runCommitmentChecks"): Promise<void>
  listSchedules(): Promise<readonly { id: string; callback: string; time: number; type: string }[]>
  cancelSchedule(id: string): Promise<void>
}

/** UserHub Commitments workflows; the Durable Object retains the RPC facade. */
export class HubCommitments {
  constructor(private readonly host: HubCommitmentsHost) {}

  /** Open commitments plus the most recent closed ones, independent of the inbox's seen and done marks. */
  listCommitments(): Commitment[] {
    return listCommitments(this.host.storage)
  }

  /** Last 100 lifecycle changes for a commitment belonging to this user. */
  commitmentHistory(input: { id: string }): CommitmentEvent[] {
    const { id } = input

    getCommitment(this.host.storage, id)

    return commitmentHistory(this.host.storage, id)
  }

  /** User controls never pretend a chat dismissal resolved an obligation. */
  changeCommitment(input: ChangeCommitmentInput): Commitment {
    const change = input
    const result = updateCommitment(this.host.storage, change, null, Date.now())

    this.broadcastCommitments()

    return result.after
  }

  /** DO-only tool entry. Identity is set by BotAgent after the normal rule/approval check. */
  async botCommitment(input: BotCommitmentInput): Promise<string> {
    const { actor, command } = input
    const bot = this.host.listBots().find((candidate) => candidate.id === actor.botId)

    if (!bot) throw new Error("The responsible bot no longer exists.")

    if (command.kind === "list") {
      return JSON.stringify(listCommitments(this.host.storage, { botId: actor.botId }))
    }

    const snapshot = this.host.storage.transactionSync(() => {
      if (command.kind === "propose")
        return createCommitment(this.host.storage, command.input, actor, Date.now())

      const result = updateCommitment(this.host.storage, command.input, actor, Date.now())

      if (!result.replay && !bot.muted && commitmentNoticeNeeded(result.before, result.after))
        this.host.queueNotice(commitmentNotice(bot, result.after))

      return result.after
    })

    this.broadcastCommitments()
    this.host.kickNotifications()

    return JSON.stringify(snapshot)
  }
  private broadcastCommitments(): void {
    const message: CommitmentsMessage = { type: "commitments", items: this.listCommitments() }

    this.host.broadcast(JSON.stringify(message))
    // Any change can move the next check (a new schedule, a closed commitment, a pause).
    this.host.waitUntil(this.planChecks())
  }
  /** The user's check settings for a commitment (instructions, schedule, paused). */
  setCommitmentChecks(input: SetCommitmentChecksInput): Commitment {
    const settings = input
    const item = setCommitmentChecks(this.host.storage, settings, Date.now())

    this.broadcastCommitments()

    return item
  }

  /**
   * The user's edit of a commitment: title and condition, its own quiet hours, or another bot
   * taking it over. The responsible bot's chat for it is made (takeover) or renamed (new title)
   * first, so the new revision points at a chat that exists.
   */
  async editCommitment(input: EditCommitmentInput): Promise<Commitment> {
    const edit = input
    const before = getCommitment(this.host.storage, edit.id)
    const botId = edit.botId ?? before.botId
    const bot = this.host.getBot(botId)
    const reassigned = botId !== before.botId

    if (reassigned && bot?.kind !== "bot") throw new Error("Pick one of your bots to take it over.")

    const refusal = reassigned && before.checkPrompt ? checkRefusal(bot) : null

    if (refusal) throw new Error(refusal)

    const title = edit.title ?? before.title

    const chat =
      bot && (reassigned || title !== before.title)
        ? await this.host.commitmentChat(bot.id, { commitmentId: before.id, title })
        : null

    const item = editCommitment(this.host.storage, edit, chat?.threadId ?? null, Date.now())

    this.broadcastCommitments()

    return item
  }

  /** Holds a commitment's alerts until a time, or clears the snooze. */
  snoozeCommitment(input: SnoozeCommitmentInput): Commitment {
    const snooze = input
    const item = snoozeCommitment(this.host.storage, snooze, Date.now())

    this.broadcastCommitments()

    return item
  }

  /** Runs a check now, on the revision the user saw; a check already running is reused. */
  checkCommitmentNow(input: CheckCommitmentNowInput): void {
    const { id, revision } = input
    const item = getCommitment(this.host.storage, id)

    if (item.revision !== revision)
      throw new Error("This commitment changed. Reopen it and try again.")

    if (item.status !== "open") throw new Error("Reopen this commitment to check it.")

    const bot = this.host.getBot(item.botId)

    if (!bot) throw new Error("The responsible bot was deleted.")

    if (bot.paused) throw new Error(`${bot.name} is paused. Resume it to check.`)

    claimCheck(this.host.storage, item, Date.now())
    this.host.waitUntil(this.runCommitmentChecks())
  }

  /** A commitment's checks, newest first, for its detail view. */
  commitmentChecks(input: { id: string }): CommitmentCheck[] {
    const { id } = input

    getCommitment(this.host.storage, id)

    return checkHistory(this.host.storage, id)
  }

  /**
   * Scheduled (and after Check now): runs every check that is due, each on its responsible bot,
   * and applies what they report. A check whose bot did not answer stays leased and is retried.
   */
  async runCommitmentChecks(): Promise<void> {
    const checks = dueChecks(
      this.host.storage,
      Date.now(),
      (botId) => this.host.getBot(botId) !== null,
    )

    try {
      await Promise.all(checks.map(async (check) => this.dispatchCheck(check)))
    } finally {
      await this.planChecks()
    }
  }

  /** One check: ask its bot to run it, then apply the report and notify when it matters. */
  private async dispatchCheck(check: CommitmentCheckRow): Promise<void> {
    const item = findCommitment(this.host.storage, check.commitment_id)
    const bot = this.host.getBot(check.bot_id)
    const refusal = checkRefusal(bot)

    if (!item || !bot || refusal) {
      const report = {
        outcome: "failed" as const,
        note: refusal ?? "The responsible bot was deleted.",
        evidence: "",
      }

      this.applyCheck(check.id, report, null)

      return
    }

    // The user paused the bot: the check is logged as skipped, counts as no failure, and the next
    // one is planned as usual.
    if (bot.paused) {
      const skipped = skipCheck(this.host.storage, check.id, BOT_PAUSED_NOTE, Date.now())

      if (skipped) this.broadcastCommitments()

      return
    }

    const run = await this.host
      .runCommitmentCheck(bot.id, { checkId: check.id, commitment: item })
      .catch(() => null)

    // No answer (the bot restarted, the call broke): the lease runs out and it is tried again.
    // Still running: the bot hands over its report when the turn ends (`finishCheck`), and the
    // lease covers a report that never arrives.
    if (!run || run.running) return

    this.applyCheck(check.id, run.report, run.threadId)
  }

  /** The responsible bot's report once a check's turn ended; a check already settled is left. */
  finishCheck(input: FinishCommitmentCheckInput): void {
    const { checkId, report, threadId } = FinishCommitmentCheckInput.parse(input)

    this.applyCheck(checkId, report, threadId)
  }

  /** Applies a check's report, notifies when the commitment newly needs the user or resolved. */
  private applyCheck(checkId: string, report: CommitmentReport | null, threadId: number | null) {
    const done = this.host.storage.transactionSync(() => {
      const result = finishCheck(this.host.storage, checkId, report, threadId, Date.now())
      const bot = result ? this.host.getBot(result.after.botId) : null

      if (result && bot && !bot.muted && commitmentNoticeNeeded(result.before, result.after)) {
        this.host.queueNotice(commitmentNotice(bot, result.after))
      }

      return result
    })

    if (!done) return

    this.broadcastCommitments()
    this.host.kickNotifications()
  }

  /** Keeps one one-shot `runCommitmentChecks` alarm at the next due check (or none). */
  public async planChecks(): Promise<void> {
    const due = nextCheckDue(this.host.storage)
    const now = Date.now()

    const planned = (await this.host.listSchedules()).filter(
      (task) => task.callback === "runCommitmentChecks",
    )

    const keep =
      due === null ? undefined : planned.find((task) => task.time * 1000 <= Math.max(due, now))

    await Promise.all(
      planned.flatMap((task) => (task === keep ? [] : [this.host.cancelSchedule(task.id)])),
    )

    if (due !== null && !keep)
      await this.host.schedule(new Date(Math.max(due, now + 1000)), "runCommitmentChecks")
  }
}
