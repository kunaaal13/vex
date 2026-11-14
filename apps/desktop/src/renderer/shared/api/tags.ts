import type { CliCommands } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import type { Tag } from "@/shared/ui/tag"

import { useHubActions } from "./hub"
import { hubQueries } from "./hub-queries"

const NO_TAGS: readonly Tag[] = []

/**
 * What a composer can tag: `bots` (a room's members), plus skills and connected MCP servers. With
 * `bot`, only that bot's skills (its own and global ones) and the servers it may use. With
 * `commands` (a CLI bot's, from `useCliCommands`), its CLI's own slash commands too, except those
 * that are the bot's skills (the CLI lists the skills Kriyabot gives it).
 */
export function useTags({
  bot,
  bots = NO_TAGS,
  commands = null,
}: {
  bot?: Bot
  bots?: readonly Tag[]
  commands?: CliCommands | null
}): Tag[] {
  const { userId } = useHubActions()
  const { data: skills } = useQuery(hubQueries.skills(userId))
  const { data: servers } = useQuery(hubQueries.mcpServers(userId))

  return useMemo(() => {
    const skillTags: Tag[] = (skills ?? []).flatMap((skill) =>
      !bot || skill.global || bot.skillIds.includes(skill.id)
        ? [{ kind: "skill", name: skill.name }]
        : [],
    )

    const serverTags: Tag[] = (servers ?? []).flatMap((server) =>
      !bot || bot.mcpServerIds.includes(server.id)
        ? [{ kind: "server", name: server.name, url: server.url }]
        : [],
    )

    const skillNames = new Set(skillTags.map((tag) => tag.name.toLowerCase()))

    const commandTags: Tag[] = (commands?.commands ?? []).flatMap((command) =>
      skillNames.has(command.name.toLowerCase())
        ? []
        : [
            {
              kind: "command",
              name: command.name,
              engine: commands?.engine ?? "CLI",
              detail: command.description,
            },
          ],
    )

    return [...bots, ...skillTags, ...commandTags, ...serverTags]
  }, [bot, bots, skills, servers, commands])
}
