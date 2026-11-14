import type { McpServerSummary } from "@kriyabot/protocol/hub-socket"
import { FEATURED_MCP_SERVERS } from "@kriyabot/tools/mcp-directory"
import { cn } from "cn"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { CatalogCard, CatalogGrid } from "@/shared/ui/catalog-card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { ExpandableText } from "@/shared/ui/expandable-text"
import { LogIn, MoreHorizontal, Unplug } from "@/shared/ui/icons"
import { SettingsEmptyState, SettingsSection } from "@/shared/ui/settings-panel"
import type { StatusTone } from "@/shared/ui/status-chip"

const STATE_TEXT = new Map([
  ["ready", "Connected"],
  ["authenticating", "Needs sign-in"],
  ["connecting", "Connecting"],
  ["discovering", "Connecting"],
  ["failed", "Failed"],
])

/** How a server's state colours its status dot. */
const STATE_TONE = new Map<string, StatusTone>([
  ["ready", "success"],
  ["authenticating", "warning"],
  ["connecting", "running"],
  ["discovering", "running"],
  ["failed", "failure"],
])

/** A ready server's status, with its tool count. */
function stateLabel(server: McpServerSummary): string {
  const label = STATE_TEXT.get(server.state) ?? server.state

  if (server.state !== "ready") return label

  return `${label} · ${server.toolCount} tool${server.toolCount === 1 ? "" : "s"}`
}

/** The user's connected servers, each with its state, sign-in and disconnect. */
export function ConnectedList({
  servers,
  onRemove,
}: {
  servers: McpServerSummary[] | null
  onRemove: (serverId: string) => Promise<void>
}) {
  const alert = useAlert()

  const disconnectRequest = useActionMutation({
    mutationFn: onRemove,
    loadingMessage: "Disconnecting…",
    successMessage: "Disconnected",
    errorMessage: "Could not disconnect",
  })

  async function onDisconnect(server: McpServerSummary) {
    const disconnect = await alert.confirm({
      title: `Disconnect ${server.name}?`,
      description: "Bots that use it lose its tools until you connect it again.",
      destructive: true,
      confirmLabel: "Disconnect",
    })

    if (!disconnect) return

    disconnectRequest.mutate(server.id)
  }

  if (servers === null) return null

  return (
    <SettingsSection title="Your servers">
      {servers.length === 0 ? (
        <SettingsEmptyState>
          No connectors yet. Pick one from the directory below, or add a custom one.
        </SettingsEmptyState>
      ) : (
        <CatalogGrid className="items-start gap-3">
          {servers.map((server) => {
            const known = FEATURED_MCP_SERVERS.find((entry) => entry.url === server.url)
            const tone = STATE_TONE.get(server.state) ?? "neutral"

            return (
              <CatalogCard
                key={server.id}
                className="bg-foreground/2"
                logo={<ServiceLogo name={known?.title ?? server.name} url={server.url} />}
                title={known?.title ?? server.name}
                subtitle={known?.description ?? hostOf(server.url)}
                aside={
                  <DropdownMenu>
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          className="rounded-full text-muted-foreground"
                          aria-label={`${server.name} actions`}
                        />
                      }
                    >
                      <MoreHorizontal aria-hidden="true" />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-44">
                      {server.authUrl ? (
                        <DropdownMenuItem
                          render={
                            <a
                              href={server.authUrl}
                              aria-label={`Sign in to ${server.name} again`}
                            />
                          }
                        >
                          <LogIn aria-hidden="true" />
                          Sign in again
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => void onDisconnect(server)}
                      >
                        <Unplug aria-hidden="true" />
                        Disconnect
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                }
                footer={
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span
                        aria-hidden="true"
                        className={cn(
                          "size-1.5 shrink-0 rounded-full",
                          STATE_DOT[tone],
                          tone === "running" && "animate-pulse",
                        )}
                      />
                      {stateLabel(server)}
                    </span>
                    {server.authUrl ? (
                      <Button
                        variant="outline"
                        size="xs"
                        render={<a href={server.authUrl}>Sign in</a>}
                      />
                    ) : null}
                  </div>
                }
              >
                {server.error ? (
                  <ExpandableText className="mt-3 text-xs text-destructive">
                    {server.error}
                  </ExpandableText>
                ) : null}
              </CatalogCard>
            )
          })}
        </CatalogGrid>
      )}
    </SettingsSection>
  )
}

/** A status tone as its dot colour. */
const STATE_DOT: Record<StatusTone, string> = {
  success: "bg-success",
  warning: "bg-warning",
  running: "bg-info",
  failure: "bg-destructive",
  neutral: "bg-muted-foreground",
  info: "bg-info",
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
