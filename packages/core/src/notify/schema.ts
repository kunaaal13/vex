import { z } from "zod"

import { ThreadId } from "../chat/ids"
import { QuietHours } from "../routines/schema"

/**
 * The user's alert policy: during `quietHours` (read on `timezone`'s clock) alerts that need them
 * wait until the quiet hours end, and plain updates are not sent. Bots keep working either way.
 */
export const NotificationSettings = z.object({
  timezone: z.string().min(1).max(80),
  quietHours: QuietHours.nullable(),
})

export type NotificationSettings = z.infer<typeof NotificationSettings>

/** One recent notification and what happened to it, for Settings; no endpoints or keys. */
export const NotificationRecord = z.object({
  id: z.string(),
  title: z.string(),
  kind: z.string(),
  at: z.int(),
  /** What enqueueing decided: `queued`, `deferred`, `quiet` (older records: `app-open`, `no-subscriptions`). */
  decision: z.string(),
  /** Delivery outcomes. */
  sent: z.int().nonnegative(),
  pending: z.int().nonnegative(),
  failed: z.int().nonnegative(),
  suppressed: z.int().nonnegative(),
})

export type NotificationRecord = z.infer<typeof NotificationRecord>

/**
 * A notification for the user's apps, sent over the hub socket when a notice is due. The app
 * shows it natively when its window is not in front; `url` is the page to open on a click.
 */
export const NotificationMessage = z.object({
  type: z.literal("notification"),
  eventId: z.string(),
  /** `test` (Settings → Notifications) shows even with the window in front. */
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  url: z.string().startsWith("/"),
  /** A later notification with the same tag replaces the earlier one (a reminder for a card). */
  tag: z.string(),
  /** The chat a finished turn's notice is about: not shown while that chat is in front. */
  chat: z.object({ botId: z.int().positive(), threadId: ThreadId }).optional(),
})

export type NotificationMessage = z.infer<typeof NotificationMessage>
