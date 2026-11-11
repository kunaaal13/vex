import type { NotificationSettings } from "@kriyabot/protocol/notifications"
import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"

/** Reads the user's alert policy (timezone, quiet hours). */
export const readNotificationSettings = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }): Promise<NotificationSettings> => {
    const settings = await (await accountHub(data.userId)).notificationSettings()

    return { timezone: settings.timezone, quietHours: settings.quietHours }
  })

/** Reads the newest notifications and what happened to each. */
export const readNotificationHistory = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => (await accountHub(data.userId)).notificationHistory())
