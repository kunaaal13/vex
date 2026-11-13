import type { Bot } from "@kriyabot/protocol/hub-socket"
import { useQuery } from "@tanstack/react-query"
import { useMemo } from "react"

import type { Tag } from "@/shared/ui/tag"

import { useHubActions } from "./hub"
import { hubQueries } from "./hub-queries"

const NO_TAGS: readonly Tag[] = []

/**
 * What a composer can tag: `bots` (a room's members), plus skills and connected MCP servers. With
 * `bot`, only that bot's skills (its own and global ones) and the servers it may use.
 */
export function useTags({ bot, bots = NO_TAGS }: { bot?: Bot; bots?: readonly Tag[] }): Tag[] {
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

    return [...bots, ...skillTags, ...serverTags]
  }, [bot, bots, skills, servers])
}
