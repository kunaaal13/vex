import { TemplateListing } from "@kriyabot/templates/template-schema"
import { createServerFn } from "@tanstack/react-start"

import { AccountInput } from "./account-input"
import { accountHub } from "./account.server"
import { BotInput } from "./bot-input"

/** Reads gallery entries with this account's connection status. */
export const readTemplates = createServerFn({ method: "GET" })
  .validator(AccountInput)
  .handler(async ({ data }) => (await accountHub(data.userId)).listTemplates())

/** Reads the template published from one bot, or null. */
export const readPublishedTemplate = createServerFn({ method: "GET" })
  .validator(BotInput)
  .handler(async ({ data }) => {
    const listing = await (await accountHub(data.userId)).templateOfBot({ botId: data.botId })

    // Parsing copies the RPC result into a plain object the server function can serialize.
    return TemplateListing.nullable().parse(listing)
  })
