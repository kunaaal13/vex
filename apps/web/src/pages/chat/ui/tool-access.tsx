import type { Bot } from "@kriyabot/protocol/hub-socket"

import { useHub } from "@/shared/api/hub"

/** Basic per-bot switches: which connected MCP servers this bot may use. */
export function ToolAccess({ bot }: { bot: Bot }) {
  const { state, actions } = useHub()
  const servers = state.mcpServers ?? []

  if (servers.length === 0) return null

  function toggle(serverId: string, on: boolean) {
    const next = on
      ? [...bot.mcpServerIds, serverId]
      : bot.mcpServerIds.filter((id) => id !== serverId)

    void actions.setBotServers(bot.id, next)
  }

  return (
    <fieldset className="flex flex-wrap items-center gap-3 border-b px-3 py-2 text-xs">
      <legend className="sr-only">Tools this bot may use</legend>
      <span className="text-muted-foreground">Tools:</span>
      {servers.map((server) => (
        <label key={server.id} className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={bot.mcpServerIds.includes(server.id)}
            onChange={(event) => toggle(server.id, event.target.checked)}
          />
          {server.name}
        </label>
      ))}
    </fieldset>
  )
}
