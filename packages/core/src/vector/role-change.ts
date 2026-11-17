import type { RoleChange } from "@vex/core/protocol/engine-event"
import type { Bot } from "@vex/core/protocol/hub-socket"

/**
 * The role change a `bot_update` makes, for the chat's "Updated its instructions" line: the bot
 * (under its new name when renamed), its role before and the new one. Null when the call leaves
 * the role as it was. Pure.
 */
export function roleChangeOf(
  bot: Pick<Bot, "id" | "name" | "role">,
  patch: { name?: string | undefined; role?: string | undefined },
): RoleChange | null {
  if (!patch.role || patch.role === bot.role) return null

  return { botId: bot.id, bot: patch.name ?? bot.name, before: bot.role, after: patch.role }
}
