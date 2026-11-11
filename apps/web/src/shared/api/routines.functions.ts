import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountBot } from "./account.server"
import { BotInput } from "./bot-input"
import { routinesOverview } from "./routines.server"

/** Reads schedules and run summaries for an owned bot. */
export const readRoutines = createServerFn({ method: "GET" })
  .validator(BotInput)
  .handler(async ({ data }) => (await accountBot(data.userId, data.botId)).listRoutines())

/** Reads every bot's routines in one request, for the cross-bot Routines page. */
export const readRoutinesOverview = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => routinesOverview(data.userId))
