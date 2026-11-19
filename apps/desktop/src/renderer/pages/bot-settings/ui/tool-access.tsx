import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import type { Bot } from "@vex/core/bots/schema"
import { mcpToolKey, type SetBotToolInput } from "@vex/core/connectors/mcp/schema"
import type { PermissionBasis, PermissionVerdict } from "@vex/core/protocol/permissions"
import { errorMessage } from "@vex/core/utils/errors"
import { cn } from "cn"
import { useState } from "react"

import { updateCachedBot } from "@/entities/bot"
import { StandingPermissionsPanel } from "@/features/standing-permissions"
import { botQueries } from "@/shared/api/bot-queries"
import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Badge } from "@/shared/ui/badge"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { ExpandableText } from "@/shared/ui/expandable-text"
import {
  CalendarClock,
  ChevronRight,
  CircleCheck,
  Search,
  ShieldAlert,
  ShieldQuestion,
  TriangleAlert,
} from "@/shared/ui/icons"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
} from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

const FILTER_FROM = 8

const VERDICT_META: Record<
  PermissionVerdict,
  { label: string; variant: "success" | "info" | "warning" | "error" }
> = {
  allow: { label: "Allowed", variant: "success" },
  ask: { label: "Asked first", variant: "info" },
  deny_with_alternative: { label: "Picked safer step", variant: "warning" },
  hard_block: { label: "Blocked", variant: "error" },
}

function verdictIcon(verdict: PermissionVerdict) {
  switch (verdict) {
    case "allow":
      return <CircleCheck className="text-success" aria-hidden="true" />
    case "ask":
      return <ShieldQuestion className="text-info" aria-hidden="true" />
    case "deny_with_alternative":
      return <TriangleAlert className="text-warning-text" aria-hidden="true" />
    default:
      return <ShieldAlert className="text-destructive" aria-hidden="true" />
  }
}

/** What an allow stood on, in the same words a person used to set it. */
function basisLabel(basis: PermissionBasis): string {
  switch (basis.kind) {
    case "standing-rule":
      return `your rule "${basis.policy}"`
    case "action-class":
      return `the class you allowed (${basis.actionClass})`
    case "consent":
      return "your confirmation of this exact action"
    case "owner-instruction":
      return `your message "${basis.excerpt}"`
    case "classifier":
      return `the safe ${basis.reason}`
  }
}

function formatAuditTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
}

/** An app's individual actions, collapsible and off/on toggled per bot. */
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
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-xs text-muted-foreground transition-colors outline-none hover:text-foreground focus-visible:focus-ring"
      >
        <ChevronRight
          className={cn("size-3.5 transition-transform", open && "rotate-90")}
          aria-hidden="true"
        />
        <span className="flex-1">Customize actions</span>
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
                placeholder={`Filter ${tools.length} actions…`}
                aria-label="Filter actions"
                autoComplete="off"
                className="h-9 w-full bg-transparent pr-3 pl-8 text-xs outline-none placeholder:text-muted-foreground focus-visible:focus-ring-field"
              />
            </div>
          ) : null}
          <ul className="max-h-72 divide-y divide-border overflow-y-auto">
            {shown.map((tool) => {
              const on = isOn(tool.name)

              return (
                <li key={tool.name} className="flex items-start gap-3 px-3 py-2">
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span
                      className="truncate text-xs font-medium text-foreground"
                      title={tool.name}
                    >
                      {tool.name.replaceAll(/[_-]+/g, " ")}
                    </span>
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
                No action matches &ldquo;{query}&rdquo;.
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </div>
  )
}

/** Everyday Permissions & Connected Apps for one assistant, with plain-English activity history. */
export function ToolAccess({ userId, bot }: { userId: string; bot: Bot }) {
  const { actions } = useHubActions()
  const serverList = useQuery(hubQueries.mcpServers(userId))
  const audits = useQuery(botQueries.permissionAudits(userId, bot.id))
  const botsKey = hubQueries.bots(userId).queryKey

  const assignment = useActionMutation({
    mutationFn: (serverIds: string[]) => actions.setBotServers(bot.id, serverIds),
    optimistic: {
      queryKey: botsKey,
      update: (bots: Bot[] | undefined, mcpServerIds) =>
        updateCachedBot(bots, bot.id, (item) => ({ ...item, mcpServerIds })),
    },
    errorMessage: "Could not update connected apps",
  })

  const toolChange = useActionMutation({
    mutationFn: (input: SetBotToolInput) => actions.setBotTool(input),
    optimistic: {
      queryKey: botsKey,
      update: (bots: Bot[] | undefined, { serverId, toolName, enabled }) =>
        updateCachedBot(bots, bot.id, (item) => {
          const key = mcpToolKey(serverId, toolName)
          const toolsOff = item.toolsOff.filter((off) => off !== key)

          return { ...item, toolsOff: enabled ? toolsOff : [...toolsOff, key] }
        }),
    },
    errorMessage: "Could not update app action",
  })

  const backgroundApps = useActionMutation({
    mutationFn: (backgroundMcp: boolean) => actions.updateBot({ botId: bot.id, backgroundMcp }),
    optimistic: {
      queryKey: botsKey,
      update: (bots: Bot[] | undefined, backgroundMcp) =>
        updateCachedBot(bots, bot.id, (item) => ({ ...item, backgroundMcp })),
    },
    errorMessage: "Could not update scheduled task access",
  })

  const servers = serverList.data ?? []
  const recentAudits = audits.data ?? []

  function toggle(serverId: string, on: boolean) {
    const next = on
      ? [...bot.mcpServerIds, serverId]
      : bot.mcpServerIds.filter((id) => id !== serverId)

    assignment.mutate(next)
  }

  return (
    <>
      <StandingPermissionsPanel userId={userId} bot={bot} />

      <SettingsSection
        title="Plugins"
        action={
          <Link
            to="/settings/mcp"
            className="text-xs text-muted-foreground transition-colors hover:text-foreground"
          >
            Manage apps
          </Link>
        }
      >
        {servers.length === 0 ? (
          <SettingsEmptyState>
            No apps connected yet.{" "}
            <Link
              to="/settings/mcp"
              className="font-medium text-foreground underline underline-offset-4"
            >
              Connect one in Settings
            </Link>
            , then switch it on here.
          </SettingsEmptyState>
        ) : (
          <SettingsCard>
            {servers.map((server) => {
              const enabled = bot.mcpServerIds.includes(server.id)
              const isOn = (name: string) => !bot.toolsOff.includes(mcpToolKey(server.id, name))
              const toolsOn = server.tools.filter((tool) => isOn(tool.name)).length
              // The plugin session's server is Vex's, not a connection the person named: say what
              // it holds, and where the apps in it are signed in.
              const title = server.plugin ? "Composio apps" : server.name

              const summary = enabled
                ? `${toolsOn} of ${server.toolCount} actions enabled`
                : `${server.toolCount} actions · off for ${bot.name}`

              return (
                <SettingsRow
                  key={server.id}
                  leading={<ServiceLogo name={title} url={server.url} />}
                  title={title}
                  description={
                    server.plugin ? (
                      <span className="grid gap-1">
                        <span>{summary}</span>
                        <span className="text-2xs text-muted-foreground">
                          The apps you connect in Settings → Plugins.
                        </span>
                      </span>
                    ) : (
                      summary
                    )
                  }
                  control={
                    <Switch
                      aria-label={`Let ${bot.name} use ${title}`}
                      checked={enabled}
                      disabled={assignment.isPending}
                      onCheckedChange={(checked) => toggle(server.id, checked)}
                    />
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
            <SettingsRow
              leading={<CalendarClock aria-hidden="true" />}
              title="Use connected apps in background tasks"
              description="Allows routines and scheduled check-ins to read from connected apps while keeping risky changes blocked unless allowed."
              control={
                <Switch
                  aria-label="Use connected apps in background tasks"
                  checked={bot.backgroundMcp}
                  disabled={backgroundApps.isPending}
                  onCheckedChange={(checked) => backgroundApps.mutate(checked)}
                />
              }
            />
          </SettingsCard>
        )}
      </SettingsSection>

      <SettingsSection title="Recent permission decisions">
        {audits.error ? (
          <p role="alert" className="text-xs text-destructive">
            {errorMessage(audits.error, "Could not load recent activity.")}
          </p>
        ) : recentAudits.length === 0 ? (
          <SettingsEmptyState>
            No recent checks recorded yet. Actions that require review appear here in plain English.
          </SettingsEmptyState>
        ) : (
          <SettingsCard>
            {recentAudits.slice(0, 15).map((entry) => {
              const meta = VERDICT_META[entry.verdict]

              return (
                <SettingsRow
                  key={entry.id}
                  leading={verdictIcon(entry.verdict)}
                  title={entry.summary}
                  description={
                    <span className="grid gap-1">
                      <span>{entry.reason}</span>
                      {entry.basis ? (
                        <span className="text-2xs text-muted-foreground">
                          Allowed by {basisLabel(entry.basis)}
                        </span>
                      ) : null}
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={meta.variant} size="sm">
                          {meta.label}
                        </Badge>
                        <span className="text-2xs text-muted-foreground">
                          {formatAuditTime(entry.createdAt)}
                        </span>
                      </span>
                    </span>
                  }
                />
              )
            })}
          </SettingsCard>
        )}
      </SettingsSection>
    </>
  )
}
