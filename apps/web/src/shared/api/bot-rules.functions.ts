import { RuleMode } from "@kriyabot/protocol/bot-socket"
import { createServerFn } from "@tanstack/react-start"
import { z } from "zod"

import { accountBot } from "./account.server"
import { BotInput } from "./bot-input"

const Rules = z.record(z.string(), RuleMode)

/** Reads a bot's tool rules (action class → mode). */
export const readRules = createServerFn({ method: "GET" })
  .validator(BotInput)
  .handler(async ({ data }) =>
    // Parsing copies the RPC result into a plain object the server function can serialize.
    Rules.parse(await (await accountBot(data.userId, data.botId)).listRules()),
  )
