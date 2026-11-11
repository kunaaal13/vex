import { z } from "zod"

import { QuietHours } from "./routines"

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
  /** What enqueueing decided: `queued`, `deferred`, `quiet`, `app-open`, `no-subscriptions`. */
  decision: z.string(),
  /** Per-browser outcomes. */
  sent: z.int().nonnegative(),
  pending: z.int().nonnegative(),
  failed: z.int().nonnegative(),
  suppressed: z.int().nonnegative(),
})

export type NotificationRecord = z.infer<typeof NotificationRecord>
