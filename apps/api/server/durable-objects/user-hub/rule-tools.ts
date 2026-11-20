import { OBSIDIAN_RULE_TOOLS } from "@vex/core/plugins/obsidian"
import { RULE_TOOLS } from "@vex/core/tools/builtin-catalog"
import type { ToolDef } from "@vex/core/tools/schema"

/**
 * The tools a saved rule may be bound to: the built-ins, plus the servers of the bot the rule is
 * scoped to. A team rule applies to every bot, so a tool any one of them offers can be the one it
 * names, and a rule about it is saved rather than refused as words about nothing.
 */
export async function collectRuleTools(
  botId: number | null,
  deps: {
    listBots: () => readonly { id: number }[]
    ownToolsOf: (botId: number) => Promise<ToolDef[]>
  },
): Promise<ToolDef[]> {
  if (botId !== null)
    return [...RULE_TOOLS, ...OBSIDIAN_RULE_TOOLS, ...(await deps.ownToolsOf(botId))]

  const own = await Promise.all(deps.listBots().map((bot) => deps.ownToolsOf(bot.id)))

  return [...RULE_TOOLS, ...OBSIDIAN_RULE_TOOLS, ...own.flat()]
}
