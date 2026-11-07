import { RuleMode } from "@kriyabot/protocol/bot-socket"
import { type Bot, mcpToolKey } from "@kriyabot/protocol/hub-socket"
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

/** Built-in tool groups, by the rule key their tools share. */
const BUILTIN_GROUPS: { actionClass: string; name: string; detail: string }[] = [
  {
    actionClass: "browser",
    name: "Browser",
    detail: "Open, read and screenshot pages; click and type",
  },
  { actionClass: "web", name: "Web fetch", detail: "Read public pages and APIs" },
  { actionClass: "memory", name: "Memory", detail: "This bot's notes (MEMORY.md and files)" },
  { actionClass: "skills", name: "Skills", detail: "Read and save skills" },
  { actionClass: "routines", name: "Routine proposals", detail: "Set up routines it suggests" },
]

/** One rule picker: how calls with this rule key are gated. */
function RuleSelect({
  label,
  value,
  onChange,
}: {
  label: string
  value: RuleMode | undefined
  onChange: (value: string) => void
}) {
  return (
    <Select value={value ?? "default"} onValueChange={onChange}>
      <SelectTrigger size="sm" aria-label={label} className="w-48">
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
  )
}

/** How this bot's built-in tools are gated, which connected MCP servers it may use, and their rules. */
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

  return (
    <div className="grid gap-5">
      <section className="grid gap-3" aria-label="Built-in tools">
        <p className="text-sm text-muted-foreground">
          Built-in tools are always on. Choose how each kind is gated; "Always allow" from an
          approval card shows up here.
        </p>
        <ul className="divide-y rounded-xl border">
          {BUILTIN_GROUPS.map((group) => (
            <li
              key={group.actionClass}
              className="flex flex-wrap items-center justify-between gap-3 p-3"
            >
              <span className="grid min-w-0">
                <span className="text-sm font-medium">{group.name}</span>
                <span className="text-xs text-muted-foreground">{group.detail}</span>
              </span>
              <RuleSelect
                label={`${group.name} rule`}
                value={rules[group.actionClass]}
                onChange={(value) => void setMode(group.actionClass, value)}
              />
            </li>
          ))}
        </ul>
      </section>
      {servers.length === 0 ? (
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
      ) : (
        <fieldset className="grid gap-3">
          <legend className="sr-only">MCP servers this bot may use</legend>
          <p className="text-sm text-muted-foreground">Turn on the MCP servers this bot may use.</p>
          <ul className="divide-y rounded-xl border">
            {servers.map((server) => {
              const enabled = bot.mcpServerIds.includes(server.id)
              const actionClass = `mcp:${server.name}`

              return (
                <li key={server.id} className="grid gap-3 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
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
                        <span className="text-xs text-muted-foreground">
                          {enabled
                            ? `${server.tools.filter((tool) => !bot.toolsOff.includes(mcpToolKey(server.id, tool.name))).length} of ${server.toolCount} tools on`
                            : `${server.toolCount} tools`}
                        </span>
                      </span>
                    </label>
                    {enabled ? (
                      <RuleSelect
                        label={`${server.name} rule`}
                        value={rules[actionClass]}
                        onChange={(value) => void setMode(actionClass, value)}
                      />
                    ) : null}
                  </div>
                  {enabled && server.tools.length > 0 ? (
                    <details className="group ml-7">
                      <summary className="cursor-pointer text-xs text-muted-foreground select-none hover:text-foreground">
                        Choose tools
                      </summary>
                      <ul className="mt-2 grid gap-1.5">
                        {server.tools.map((tool) => {
                          const on = !bot.toolsOff.includes(mcpToolKey(server.id, tool.name))

                          return (
                            <li key={tool.name}>
                              <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-1 py-1 hover:bg-muted/50">
                                <input
                                  type="checkbox"
                                  aria-label={`Allow ${tool.name}`}
                                  className="mt-0.5 size-3.5 accent-primary"
                                  checked={on}
                                  onChange={(event) =>
                                    void actions.setBotTool({
                                      botId: bot.id,
                                      serverId: server.id,
                                      toolName: tool.name,
                                      enabled: event.target.checked,
                                    })
                                  }
                                />
                                <span className="grid min-w-0">
                                  <code className="truncate text-xs">{tool.name}</code>
                                  {tool.description ? (
                                    <span className="line-clamp-2 text-xs text-muted-foreground">
                                      {tool.description}
                                    </span>
                                  ) : null}
                                </span>
                              </label>
                            </li>
                          )
                        })}
                      </ul>
                    </details>
                  ) : null}
                </li>
              )
            })}
          </ul>
        </fieldset>
      )}
    </div>
  )
}
