import { botAgentName } from "@kriyabot/auth/access"
import { identify } from "@kriyabot/auth/session"
import { BotId } from "@kriyabot/protocol/hub-socket"
import { createFileRoute } from "@tanstack/react-router"
import { getAgentByName } from "agents"
import { env } from "cloudflare:workers"
import { z } from "zod"

/** What a notification button sends: Allow once or Deny, never Always (that needs the card). */
const NotificationAnswer = z.object({
  botId: BotId,
  cardId: z.string().min(1).max(200),
  decision: z.enum(["allow", "deny"]),
})

/**
 * Allow or Deny pressed on an approval push (the service worker posts here with the session
 * cookie). Same-origin only; the bot must be the signed-in user's. A card already answered stays
 * as it was.
 */
export const Route = createFileRoute("/api/cards/answer")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const user = await identify(request, env)

        if (!user) return new Response("Unauthorized", { status: 401 })

        if (request.headers.get("Origin") !== new URL(request.url).origin) {
          return new Response("Forbidden", { status: 403 })
        }

        const parsed = NotificationAnswer.safeParse(await request.json().catch(() => null))

        if (!parsed.success) return new Response("Bad request", { status: 400 })

        const { botId, cardId, decision } = parsed.data
        const hub = await getAgentByName(env.USER_HUB, user.id)

        if (!(await hub.hasBot(botId))) return new Response("Not found", { status: 404 })

        const bot = await getAgentByName(env.BOT_AGENT, botAgentName(user.id, botId))

        try {
          await bot.answer({ cardId, decision })
        } catch {
          // The card is gone (its chat was deleted): the service worker opens the chat instead.
          return new Response("Not found", { status: 404 })
        }

        return new Response(null, { status: 204 })
      },
    },
  },
})
