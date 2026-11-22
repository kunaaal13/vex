import { BotId } from "@vex/core/bots/schema"
import { Hono } from "hono"
import { z } from "zod"

import { type ApiEnv, userBot, validate } from "../context"

/** What a notification button sends: Allow once or Deny, never Always (that needs the card). */
const NotificationAnswer = z.object({
  botId: BotId,
  cardId: z.string().min(1).max(200),
  decision: z.enum(["allow", "deny"]),
})

/** Approval answers sent by authenticated notification actions. */
export const notificationAnswers = new Hono<ApiEnv>()
  /** Allow or Deny pressed on an approval notification. A card already answered stays as it was. */
  .post("/cards/answer", validate("json", NotificationAnswer), async (c) => {
    const { botId, cardId, decision } = c.req.valid("json")
    const bot = await userBot(c.env, c.get("user"), botId)

    try {
      if (await bot.answer({ cardId, decision })) return c.body(null, 409)
    } catch {
      // The card is gone (its chat was deleted): the notification opens the chat instead.
      return c.text("Not found", 404)
    }

    return c.body(null, 204)
  })
