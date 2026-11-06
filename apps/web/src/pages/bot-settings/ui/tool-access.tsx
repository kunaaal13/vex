import { RuleMode } from "@kriyabot/protocol/bot-socket"
import type { Bot } from "@kriyabot/protocol/hub-socket"
import { Link } from "@tanstack/react-router"
import { useAgent } from "agents/react"
import { useCallback, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

type Rules = Record<string, RuleMode>

const RULE_OPTIONS: { value: RuleMode | "default"; label: string }[] = [
  { value: "default", label: "Reads run, changes ask" },
  { value: "allow", label: "Always allow" },
  { value: "ask", label: "Ask every time" },
  { value: "block", label: "Block" },
]

/** Which connected MCP servers this bot may use, and how each server's calls are gated. */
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

  if (servers.length === 0) {
    return (
      <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        No MCP servers connected yet.{" "}
        <Link
          to="/settings/mcp"
          className="font-medium text-foreground underline underline-offset-4"
        >
          Connect one in Settings
        </Link>
        .
      </p>
    )
  }

  return (
    <fieldset className="grid gap-3">
      <legend className="sr-only">Tools this bot may use</legend>
      <p className="text-sm text-muted-foreground">
        Built-in tools (memory, web fetch) are always on. Turn on the servers this bot may use.
      </p>
      <ul className="divide-y rounded-xl border">
        {servers.map((server) => {
          const enabled = bot.mcpServerIds.includes(server.id)
          const actionClass = `mcp:${server.name}`

          return (
            <li key={server.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <label className="flex min-w-0 cursor-pointer items-center gap-3">
                <input
                  type="checkbox"
                  aria-label={`Let this bot use ${server.name}`}
                  className="size-4 accent-primary"
                  checked={enabled}
                  onChange={(event) => toggle(server.id, event.target.checked)}
                />
                <span className="grid min-w-0">
                  <span className="truncate text-sm font-medium">{server.name}</span>
                  <span className="text-xs text-muted-foreground">{server.toolCount} tools</span>
                </span>
              </label>
              {enabled ? (
                <Select
                  value={rules[actionClass] ?? "default"}
                  onValueChange={(value) => void setMode(actionClass, value)}
                >
                  <SelectTrigger size="sm" aria-label={`${server.name} rule`} className="w-48">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent align="end">
                    {RULE_OPTIONS.map((option) => (
                      <SelectItem key={option.value} value={option.value}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : null}
            </li>
          )
        })}
      </ul>
    </fieldset>
  )
}
