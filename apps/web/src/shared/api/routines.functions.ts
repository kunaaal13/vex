import { createServerFn } from "@tanstack/react-start"

import { accountBot } from "./account.server"
import { BotInput } from "./bot-input"

/** Reads schedules and run summaries for an owned bot. */
export const readRoutines = createServerFn({ method: "GET" })
  .validator(BotInput)
  .handler(async ({ data }) => (await accountBot(data.userId, data.botId)).listRoutines())
