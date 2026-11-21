import { type Bot } from "@vex/core/bots/schema"
import { commitmentNoticeCurrent } from "@vex/core/commitments/lifecycle"
import { cardNeedsUser } from "@vex/core/desk/desk"
import {
  deliveryAction,
  type DeliveryOutcome,
  deliveryTiming,
  drainPlan,
  nextDrainAt,
  parseQuietHours,
} from "@vex/core/notify/outbox-policy"
import type { PushNotice } from "@vex/core/notify/push-messages"
import {
  commitmentNoticeReason,
  deskNoticeCardId,
  noticeBotId,
  testNotice,
} from "@vex/core/notify/push-messages"
import type { NotificationSettings } from "@vex/core/notify/schema"
import { type NotificationMessage, type NotificationRecord } from "@vex/core/notify/schema"
import { RoomId } from "@vex/core/rooms/schema"
import { isTimezone } from "@vex/core/routines/schedule"
import { findCommitment } from "@vex/server/commitments/store"
import { getDeskCard } from "@vex/server/desk/store"
import {
  claimNotices,
  deferNotice,
  enqueueNotice,
  finishNotice,
  nextNoticeDue,
  type NoticeDelivery,
  noticeSummary,
  notificationRecords,
} from "@vex/server/notify/outbox"
import {
  sendWebPush,
  type WebPushEnv,
  webPushSubscriptionIds,
  webPushVapid,
} from "@vex/server/notify/web-push"
import type { Agent } from "agents"

interface HubNotificationsHost {
  env: WebPushEnv
  storage: DurableObjectStorage
  sql: Agent<Env>["sql"]
  getBot(botId: number): Bot | null
  hasBot(botId: number): boolean
  hasRoom(roomId: number): boolean
  hasConnections(): boolean
  hasOpenCard(botId: number, cardId: string): Promise<boolean>
  hasOpenPermissionRequest(
    botId: number,
    input: { threadId: number; requestId: string; displayedSeq: number },
  ): Promise<boolean>
  sessionCanNotify(hash: string): Promise<boolean>
  broadcast(message: string): void
  waitUntil(promise: Promise<void>): void
  schedule(when: Date, callback: "drainNotifications"): Promise<void>
  listSchedules(): Promise<readonly { id: string; callback: string; time: number; type: string }[]>
  cancelSchedule(id: string): Promise<void>
}
const APPS_ENDPOINT = "apps"
const CARD_RECHECK_TIMEOUT_MS = 10_000

/** Recognizes the existing subjectless roomNotice format, including already queued rows. */
function roomNoticeId(notice: PushNotice): number | null {
  if (notice.subject || notice.kind !== "update") return null

  const match = /^room:([1-9]\d*):[\s\S]+$/u.exec(notice.eventId)?.[1]

  if (!match) return null

  const room = RoomId.safeParse(Number(match))

  if (!room.success) return null

  const id = room.data

  return notice.url === `/rooms/${id}` && notice.tag === `room-${id}` ? id : null
}

/** UserHub Notifications workflows; the Durable Object retains the RPC facade. */
export class HubNotifications {
  constructor(private readonly host: HubNotificationsHost) {}

  /** Waits for the test notice drain and returns the delivery counts. */
  async testPush(): Promise<{ sent: number; total: number }> {
    const notice = testNotice(crypto.randomUUID())

    this.queueNotice(notice)
    await this.drainNotifications()

    return noticeSummary(this.host.storage, notice.eventId)
  }

  /**
   * Records one notice and returns; delivery to the user's apps runs in the background (the app
   * decides whether to show it: not while its window is in front, or for a turn's notice, not
   * while that chat is). DO RPC for this user's BotAgents and RoomAgents.
   */
  async notify(input: PushNotice): Promise<void> {
    const notice = input
    const botId = noticeBotId(notice)

    // A muted bot sends no updates; its cards and replies still show in Inbox. What needs the user
    // (an approval) still notifies, or the bot would wait silently until the card expires.
    if (notice.kind !== "needs-you" && botId !== null && this.host.getBot(botId)?.muted === true)
      return

    this.queueNotice(notice)
    this.kickNotifications()
  }

  /** Persist before network I/O; safe to call inside a commitment's transaction. */
  public queueNotice(notice: PushNotice): void {
    const now = Date.now()

    const subscriptions =
      (notice.kind === "needs-you" || notice.kind === "test") && webPushVapid(this.host.env)
        ? webPushSubscriptionIds(this.host.storage)
        : []

    enqueueNotice(
      this.host.storage,
      notice,
      [APPS_ENDPOINT, ...subscriptions],
      false,
      now,
      this.noticeTiming(notice, now),
    )
  }

  /**
   * When a notice may go: quiet hours, and a commitment's alerts held while it is snoozed and
   * during its own quiet hours.
   */
  private noticeTiming(notice: PushNotice, now: number) {
    const subject = notice.subject

    const item =
      subject?.kind === "commitment" ? findCommitment(this.host.storage, subject.id) : null
    const deskId = deskNoticeCardId(notice)
    const desk = deskId ? getDeskCard(this.host.storage, deskId) : null

    return deliveryTiming(notice.kind, now, this.notificationSettings(), {
      notBefore: item?.snoozedUntil ?? (desk?.status === "snoozed" ? desk.snoozeUntil : null),
      quiet: item ? { quietHours: item.quietHours, timezone: item.timezone } : null,
    })
  }

  /** The user's alert policy: timezone and quiet hours (none until set). */
  notificationSettings(): NotificationSettings {
    const [row] = this.host.sql<{ timezone: string; quiet_hours: string | null }>`
      SELECT timezone, quiet_hours FROM notification_settings WHERE id = 1`

    if (!row) return { timezone: "UTC", quietHours: null }

    return { timezone: row.timezone, quietHours: parseQuietHours(row.quiet_hours) }
  }

  /**
   * Saves the alert policy. Waiting deliveries are looked at again at once, so ending quiet hours
   * early sends what was held.
   */
  setNotificationSettings(input: NotificationSettings): void {
    const { timezone, quietHours } = input

    if (!isTimezone(timezone)) throw new Error(`${timezone} is not a timezone. Try Asia/Kolkata.`)

    const quiet = quietHours ? JSON.stringify(quietHours) : null

    this.host
      .sql`INSERT INTO notification_settings (id, timezone, quiet_hours) VALUES (1, ${timezone}, ${quiet})
      ON CONFLICT (id) DO UPDATE SET timezone = excluded.timezone, quiet_hours = excluded.quiet_hours`
    this.host
      .sql`UPDATE notification_deliveries SET next_at = ${Date.now()} WHERE status = 'pending'`
    this.kickNotifications()
  }

  /** The newest notifications and what happened to each, for Settings → Notifications. */
  notificationHistory(): NotificationRecord[] {
    return notificationRecords(this.host.storage)
  }

  /** Drain now in the background, with an alarm one lease later in case that drain dies. */
  public kickNotifications(): void {
    this.host.waitUntil(
      this.planNotificationDrain(true).then(async () => this.drainNotifications()),
    )
  }

  /**
   * Keeps exactly one one-shot `drainNotifications` alarm at the earliest due delivery (or none),
   * and cancels any recurring one (the retired minute cron).
   */
  public async planNotificationDrain(backstop: boolean): Promise<void> {
    const now = Date.now()
    const wanted = nextDrainAt(nextNoticeDue(this.host.storage, now), now, backstop)

    const planned = (await this.host.listSchedules()).flatMap((task) =>
      task.callback === "drainNotifications"
        ? [
            {
              id: task.id,
              at: task.time * 1000,
              recurring: task.type === "cron" || task.type === "interval",
            },
          ]
        : [],
    )

    const plan = drainPlan(planned, wanted, now)

    await Promise.all(plan.cancel.map(async (id) => this.host.cancelSchedule(id)))

    if (plan.at !== null) await this.host.schedule(new Date(plan.at), "drainNotifications")
  }

  /** Sends claimed endpoints independently, then plans the next drain. Expired updates never retry. */
  async drainNotifications(): Promise<void> {
    const deliveries = claimNotices(this.host.storage, Date.now())

    try {
      await Promise.all(deliveries.map(async (delivery) => this.deliver(delivery)))
    } finally {
      await this.planNotificationDrain(false)
    }
  }

  /** One claimed delivery: the policy, quiet hours, the state recheck, then the selected destination. */
  private async deliver(delivery: NoticeDelivery): Promise<void> {
    const action = deliveryAction({ watching: false, kind: delivery.notice.kind, subscribed: true })

    if (action !== "send") {
      finishNotice(this.host.storage, delivery, action, Date.now())

      return
    }

    // Quiet hours may have begun (or been set) since this notice was queued.
    const now = Date.now()
    const timing = this.noticeTiming(delivery.notice, now)

    if (timing.drop) {
      finishNotice(this.host.storage, delivery, "suppressed", now)

      return
    }

    if (timing.at > now) {
      deferNotice(this.host.storage, delivery, timing.at)

      return
    }

    const outcome = await this.deliverCurrentNotice(delivery).catch(() => "failed" as const)

    finishNotice(this.host.storage, delivery, outcome, Date.now())
  }

  /** Recheck actionable state immediately before delivery, including retries. */
  private async deliverCurrentNotice(delivery: NoticeDelivery): Promise<DeliveryOutcome> {
    const { notice, endpoint, expiresAt } = delivery
    const subject = notice.subject
    const deskId = deskNoticeCardId(notice)

    if (deskId) {
      const current = getDeskCard(this.host.storage, deskId)

      if (!current || !cardNeedsUser(current, Date.now())) return "suppressed"
    }

    if (subject?.kind === "commitment") {
      const current = findCommitment(this.host.storage, subject.id)

      if (!commitmentNoticeCurrent(current, commitmentNoticeReason(notice))) return "suppressed"
    }

    if (subject?.kind === "card") {
      if (!this.host.hasBot(subject.botId)) return "suppressed"

      const open = await withTimeout(
        this.host.hasOpenCard(subject.botId, subject.cardId),
        CARD_RECHECK_TIMEOUT_MS,
      )

      if (!open) return "suppressed"
    }

    if (subject?.kind === "permission") {
      const { botId, threadId, requestId, displayedSeq } = subject

      if (!this.host.hasBot(botId)) return "suppressed"

      const open = await withTimeout(
        this.host.hasOpenPermissionRequest(botId, { threadId, requestId, displayedSeq }),
        CARD_RECHECK_TIMEOUT_MS,
      )

      if (!open) return "suppressed"
    }

    if (endpoint === APPS_ENDPOINT) {
      const roomId = roomNoticeId(notice)

      if (roomId !== null && !this.host.hasRoom(roomId)) return "suppressed"

      return this.showOnApps(notice)
    }

    return sendWebPush(this.host.storage, this.host.env, endpoint, notice, expiresAt, (hash) =>
      this.host.sessionCanNotify(hash),
    )
  }

  /**
   * Sends a notice to every app this user has open (the desktop app keeps its socket while its
   * window is hidden). None open: `failed`, so the outbox retries a few times before giving up.
   */
  private showOnApps(notice: PushNotice): DeliveryOutcome {
    if (!this.host.hasConnections()) return "failed"

    const message: NotificationMessage = {
      type: "notification",
      eventId: notice.eventId,
      kind: notice.kind,
      title: notice.title,
      body: notice.body,
      url: notice.url,
      tag: notice.tag,
    }

    // A turn's notice names its chat, so the app can skip it while that chat is in front.
    if (notice.subject?.kind === "chat") {
      message.chat = { botId: notice.subject.botId, threadId: notice.subject.threadId }
    }

    this.host.broadcast(JSON.stringify(message))

    return "sent"
  }
}
/** Rejects when `promise` has not settled within `ms`, so a hung RPC cannot outlive a lease. */
async function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined

  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`Timed out after ${ms} ms`)), ms)
  })

  try {
    return await Promise.race([promise, timeout])
  } finally {
    clearTimeout(timer)
  }
}
