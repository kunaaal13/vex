import { createServerFn } from "@tanstack/react-start"

import { accountBot } from "./account.server"
import { BotInput } from "./bot-input"

/** Reads memory file summaries without opening a browser socket. */
export const readMemoryFiles = createServerFn({ method: "GET" })
  .validator(BotInput)
  .handler(async ({ data }) => (await accountBot(data.userId, data.botId)).listMemoryFiles())
