import { createServerFn } from "@tanstack/react-start"

import { accountBot } from "./account.server"
import { BotInput } from "./bot-input"

/** Reads webhook summaries; one-time URL/signing secrets are never cached here. */
export const readWebhooks = createServerFn({ method: "GET" })
  .validator(BotInput)
  .handler(async ({ data }) => (await accountBot(data.userId, data.botId)).listWebhooks())
