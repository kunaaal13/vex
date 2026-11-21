import { botAgentName } from "@vex/core/auth/access"
import { accountExists } from "@vex/server/auth/accounts"
import { isDisabled } from "@vex/server/usage/monthly-turns"
import { getAgentByName } from "agents"

import type { WebhookDeps } from "./webhook"

/**
 * The webhook route's roster reads and bot, from the Worker's bindings. Kept apart from the route
 * so the route's checks run in tests without the Agents SDK's runtime.
 */
export function webhookDeps(env: Env): WebhookDeps {
  return {
    accountLive: async (userId) => {
      const exists = await accountExists(env.DB, userId)

      return exists && !(await isDisabled(env, userId))
    },
    hasBot: (userId, botId) => env.USER_HUB.getByName(userId).hasBot(botId),
    deliver: async (userId, botId, hookId, secret, delivery) => {
      const bot = await getAgentByName(env.BOT_AGENT, botAgentName(userId, botId))

      return bot.webhookDelivery(hookId, secret, delivery)
    },
  }
}
