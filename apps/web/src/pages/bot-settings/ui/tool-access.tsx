import { RuleMode } from "@kriyabot/protocol/bot-socket"
import { type Bot, mcpToolKey } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { useAgent } from "agents/react"
import { cn } from "cn"
import {
  BookOpen,
  Brain,
  CalendarClock,
  ChevronRight,
  Download,
  FileDown,
  Globe,
  type LucideIcon,
  PanelsTopLeft,
  Search,
} from "lucide-react"
import { useState } from "react"

import { botKeys } from "@/shared/api/bot-queries"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { ExpandableText } from "@/shared/ui/expandable-text"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
} from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

type Rules = Record<string, RuleMode>

/** How a kind of tool call is gated, in the words the picker shows. */
const RULE_OPTIONS: { value: RuleMode | "default"; label: string; detail: string }[] = [
  {
    value: "default",
    label: "Ask before changes",
    detail: "Reading runs on its own; anything that changes something waits for you.",
  },
  { value: "allow", label: "Allow everything", detail: "Never asks. Use for tools you trust." },
  { value: "ask", label: "Ask every time", detail: "Every call waits for your OK." },
  { value: "block", label: "Off", detail: "The bot cannot use these tools." },
]

/** Built-in tool groups, by the rule key their tools share. */
const BUILTIN_GROUPS: { actionClass: string; name: string; detail: string; icon: LucideIcon }[] = [
  {
    actionClass: "browser",
    name: "Browser",
    detail: "Open, read and screenshot pages; click and type",
    icon: Globe,
  },
  { actionClass: "web", name: "Web fetch", detail: "Read public pages and APIs", icon: Download },
  {
    actionClass: "memory",
    name: "Memory",
    detail: "This bot's notes (MEMORY.md and files)",
    icon: Brain,
  },
  { actionClass: "skills", name: "Skills", detail: "Read and save skills", icon: BookOpen },
  {
    actionClass: "files",
    name: "Files",
    detail: "Share files you can download from the chat",
    icon: FileDown,
  },
  {
    actionClass: "views",
    name: "Views",
    detail: "Show charts, tables and small dashboards in the chat",
    icon: PanelsTopLeft,
  },
  {
    actionClass: "routines",
    name: "Routine proposals",
    detail: "Set up routines it suggests",
    icon: CalendarClock,
  },
]

/** Tool lists longer than this get a filter box. */
const FILTER_FROM = 8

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
    <Select value={value ?? "default"} onValueChange={onChange} items={RULE_OPTIONS}>
      <SelectTrigger size="sm" aria-label={label} className="w-44">
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end" className="w-72">
        {RULE_OPTIONS.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span className="grid gap-0.5 py-0.5">
              <span>{option.label}</span>
              <span className="text-xs text-muted-foreground">{option.detail}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/** An MCP server's tools, each on or off for this bot, filterable when there are many. */
function ServerTools({
  tools,
  isOn,
  onToggle,
}: {
  tools: readonly { name: string; description?: string | undefined }[]
  isOn: (name: string) => boolean
  onToggle: (name: string, on: boolean) => void
}) {
  const [open, setOpen] = useState(false)

  const [query, setQuery] = useState("")

  const needle = query.trim().toLowerCase()

  const shown = needle
    ? tools.filter(
        (tool) =>
          tool.name.toLowerCase().includes(needle) ||
          (tool.description ?? "").toLowerCase().includes(needle),
      )
    : tools

  const onCount = tools.filter((tool) => isOn(tool.name)).length

  return (
    <div className="mt-2.5 ml-11 rounded-lg border border-border bg-background/40">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ChevronRight
          className={cn("size-3.5 transition-transform", open && "rotate-90")}
          aria-hidden="true"
        />
        <span className="flex-1">Choose tools</span>
        <span className="tabular-nums">
          {onCount} of {tools.length} on
        </span>
      </button>
      {open ? (
        <div className="border-t border-border">
          {tools.length > FILTER_FROM ? (
            <div className="relative border-b border-border">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-3.5 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={`Filter ${tools.length} tools…`}
                aria-label="Filter tools"
                autoComplete="off"
                className="h-9 w-full bg-transparent pr-3 pl-8 text-xs outline-none placeholder:text-muted-foreground/70"
              />
            </div>
          ) : null}
          <ul className="max-h-72 divide-y divide-border overflow-y-auto">
            {shown.map((tool) => {
              const on = isOn(tool.name)

              return (
                <li key={tool.name} className="flex items-start gap-3 px-3 py-2">
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <code className="truncate text-xs text-foreground" title={tool.name}>
                      {tool.name}
                    </code>
                    {tool.description ? (
                      <ExpandableText lines={1} className="text-xs text-muted-foreground">
                        {tool.description}
                      </ExpandableText>
                    ) : null}
                  </span>
                  <Switch
                    aria-label={`Allow ${tool.name}`}
                    checked={on}
                    onCheckedChange={(checked) => onToggle(tool.name, checked)}
                  />
                </li>
              )
            })}
            {shown.length === 0 ? (
              <li className="px-3 py-4 text-center text-xs text-muted-foreground">
                No tool matches “{query}”.
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/** How this bot's built-in tools are gated, which connected MCP servers it may use, and their rules. */
export function ToolAccess({ userId, bot }: { userId: string; bot: Bot }) {
  const { actions } = useHubActions()

  const serverList = useQuery(hubQueries.mcpServers(userId))

  const agent = useAgent({ agent: "bot-agent", name: `${userId}:${bot.id}` })

  const queryClient = useQueryClient()

  const queryKey = botKeys.resource(userId, bot.id, "rules")

  const ruleList = useQuery({
    queryKey,
    queryFn: async () => {
      await agent.ready

      return agent.call<Rules>("listRules")
    },
  })

  const assignment = useActionMutation({
    mutationFn: (serverIds: string[]) => actions.setBotServers(bot.id, serverIds),
    successMessage: "Servers updated",
    errorMessage: "Could not update servers",
  })

  const toolChange = useActionMutation({
    mutationFn: actions.setBotTool,
    successMessage: "Tool updated",
    errorMessage: "Could not update tool",
  })

  const ruleChange = useActionMutation({
    mutationFn: async ({ actionClass, mode }: { actionClass: string; mode: RuleMode | null }) => {
      await agent.ready
      await agent.call("setRule", [{ actionClass, mode }])
      await queryClient.invalidateQueries({ queryKey })
    },
    successMessage: "Rule updated",
    errorMessage: "Could not update rule",
  })

  const rules = ruleList.data ?? {}

  const servers = serverList.data ?? []

  function toggle(serverId: string, on: boolean) {
    const next = on
      ? [...bot.mcpServerIds, serverId]
      : bot.mcpServerIds.filter((id) => id !== serverId)

    assignment.mutate(next)
  }

  function setMode(actionClass: string, value: string) {
    const parsed = RuleMode.safeParse(value)

    const mode = parsed.success ? parsed.data : null

    ruleChange.mutate({ actionClass, mode })
  }

  return (
    <>
      {ruleList.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(ruleList.error, "Could not load rules.")}
        </p>
      ) : null}
      <SettingsSection title="Built-in tools">
        <SettingsCard>
          {BUILTIN_GROUPS.map((group) => {
            const Icon = group.icon

            return (
              <SettingsRow
                key={group.actionClass}
                leading={<Icon aria-hidden="true" />}
                title={group.name}
                description={group.detail}
                control={
                  <RuleSelect
                    label={`${group.name} rule`}
                    value={rules[group.actionClass]}
                    onChange={(value) => setMode(group.actionClass, value)}
                  />
                }
              />
            )
          })}
        </SettingsCard>
        <p className="px-1 pt-1 text-xs text-muted-foreground">
          Always on. &ldquo;Always allow&rdquo; on an approval card changes the rule here.
        </p>
      </SettingsSection>

      <SettingsSection
        title="MCP servers"
        action={
          <Link
            to="/settings/mcp"
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            Manage servers
          </Link>
        }
      >
        {servers.length === 0 ? (
          <SettingsEmptyState>
            No MCP servers connected.{" "}
            <Link
              to="/settings/mcp"
              className="font-medium text-foreground underline underline-offset-4"
            >
              Connect one in Settings
            </Link>
            , then turn it on here.
          </SettingsEmptyState>
        ) : (
          <SettingsCard>
            {servers.map((server) => {
              const enabled = bot.mcpServerIds.includes(server.id)

              const actionClass = `mcp:${server.name}`

              const isOn = (name: string) => !bot.toolsOff.includes(mcpToolKey(server.id, name))

              const toolsOn = server.tools.filter((tool) => isOn(tool.name)).length

              const summary = enabled
                ? `${toolsOn} of ${server.toolCount} tools on`
                : `${server.toolCount} tools · off for this bot`

              return (
                <SettingsRow
                  key={server.id}
                  leading={<ServiceLogo name={server.name} url={server.url} />}
                  title={server.name}
                  description={summary}
                  control={
                    <>
                      {enabled ? (
                        <RuleSelect
                          label={`${server.name} rule`}
                          value={rules[actionClass]}
                          onChange={(value) => setMode(actionClass, value)}
                        />
                      ) : null}
                      <Switch
                        aria-label={`Let this bot use ${server.name}`}
                        checked={enabled}
                        disabled={assignment.isPending}
                        onCheckedChange={(checked) => toggle(server.id, checked)}
                      />
                    </>
                  }
                >
                  {enabled && server.tools.length > 0 ? (
                    <ServerTools
                      tools={server.tools}
                      isOn={isOn}
                      onToggle={(toolName, on) =>
                        toolChange.mutate({
                          botId: bot.id,
                          serverId: server.id,
                          toolName,
                          enabled: on,
                        })
                      }
                    />
                  ) : null}
                </SettingsRow>
              )
            })}
          </SettingsCard>
        )}
      </SettingsSection>
    </>
  )
}
