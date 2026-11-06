import { RuleMode } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { useAgent } from "agents/react"
import { useCallback, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"

type Rules = Record<string, RuleMode>

/** Basic per-bot switches: which connected MCP servers this bot may use, and how each is gated. */
export function ToolAccess({ userId, bot }: { userId: string; bot: Bot }) {
  const { state, actions } = useHub()
  const [rules, setRules] = useState<Rules>({})
  const agent = useAgent({ agent: "bot-agent", name: `${userId}:${bot.id}` })
  const servers = state.mcpServers ?? []

  const loadRules = useCallback(async () => {
    setRules(await agent.call<Rules>("listRules"))
  }, [agent])

  useEffect(() => {
    void agent.ready.then(loadRules)
  }, [agent, loadRules])

  if (servers.length === 0) return null

  function toggle(serverId: string, on: boolean) {
    const next = on
      ? [...bot.mcpServerIds, serverId]
      : bot.mcpServerIds.filter((id) => id !== serverId)

    void actions.setBotServers(bot.id, next)
  }

  async function setMode(actionClass: string, value: string) {
    const parsed = RuleMode.safeParse(value)
    const mode = parsed.success ? parsed.data : null

    await agent.call("setRule", [{ actionClass, mode }])
    await loadRules()
  }

  return (
    <fieldset className="flex flex-wrap items-center gap-4 border-b px-3 py-2 text-xs">
      <legend className="sr-only">Tools this bot may use</legend>
      <span className="text-muted-foreground">Tools:</span>
      {servers.map((server) => {
        const enabled = bot.mcpServerIds.includes(server.id)
        const actionClass = `mcp:${server.name}`

        return (
          <span key={server.id} className="flex items-center gap-2">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(event) => toggle(server.id, event.target.checked)}
              />
              {server.name}
            </label>
            {enabled ? (
              <select
                aria-label={`${server.name} rule`}
                value={rules[actionClass] ?? "default"}
                onChange={(event) => void setMode(actionClass, event.target.value)}
                className="h-6 rounded border bg-transparent px-1"
              >
                <option value="default">default (reads run, changes ask)</option>
                <option value="allow">always allow</option>
                <option value="ask">ask first</option>
                <option value="block">block</option>
              </select>
            ) : null}
          </span>
        )
      })}
    </fieldset>
  )
}
