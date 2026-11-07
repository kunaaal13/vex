import type { Bot, Skill } from "@kriyabot/protocol/hub-socket"
import { useEffect, useMemo, useState } from "react"

import type { Tag } from "@/shared/ui/tag"

import { useHub } from "./hub"

/** A skill's description, cut to fit beside its name in the tag list. */
const short = (text: string) => (text.length > 40 ? `${text.slice(0, 39)}…` : text)

/**
 * What a composer can tag: `bots` (a room's members), plus skills and connected MCP servers. With
 * `bot`, only that bot's skills (its own and global ones) and the servers it may use.
 */
export function useTags({ bot, bots = [] }: { bot?: Bot; bots?: readonly Tag[] }): Tag[] {
  const { state, actions } = useHub()
  const [skills, setSkills] = useState<Skill[]>([])

  useEffect(() => {
    let live = true

    void actions
      .listSkills()
      .then((list) => live && setSkills(list))
      .catch(() => undefined)

    return () => {
      live = false
    }
  }, [actions])

  const servers = state.mcpServers

  return useMemo(() => {
    const skillTags: Tag[] = skills
      .filter((skill) => !bot || skill.global || bot.skillIds.includes(skill.id))
      .map((skill) => ({ kind: "skill", name: skill.name, detail: short(skill.description) }))
    const serverTags: Tag[] = (servers ?? [])
      .filter((server) => !bot || bot.mcpServerIds.includes(server.id))
      .map((server) => ({ kind: "server", name: server.name, url: server.url }))

    return [...bots, ...skillTags, ...serverTags]
  }, [bot, bots, skills, servers])
}
