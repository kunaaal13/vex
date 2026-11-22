import { FEATURED_MCP_SERVERS } from "@vex/core/connectors/mcp/directory"
import type { McpServerSummary } from "@vex/core/connectors/mcp/schema"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAlert } from "@/shared/ui/alert"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { ExpandableText } from "@/shared/ui/expandable-text"
import { LogIn, MoreHorizontal, Unplug } from "@/shared/ui/icons"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from "@/shared/ui/settings-panel"

const STATE_TEXT = new Map([
  ["ready", "Connected"],
  ["authenticating", "Needs sign-in"],
  ["connecting", "Connecting"],
  ["discovering", "Connecting"],
  ["failed", "Failed"],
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
    <SettingsSection title="Connected">
      {servers.length === 0 ? (
        <SettingsEmptyState>
          Connect a tool from the directory below or add a custom connector.
        </SettingsEmptyState>
      ) : (
        <SettingsCard>
          {servers.map((server) => {
            const known = FEATURED_MCP_SERVERS.find((entry) => entry.url === server.url)

            return (
              <SettingsRow
                key={server.id}
                logo={<ServiceLogo name={known?.title ?? server.name} url={server.url} />}
                title={known?.title ?? server.name}
                description={known?.description ?? hostOf(server.url)}
                status={<SettingsStatus>{stateLabel(server)}</SettingsStatus>}
                control={
                  <span className="flex items-center gap-2">
                    {server.authUrl ? (
                      <Button
                        variant="outline"
                        size="sm"
                        render={<a href={server.authUrl}>Sign in</a>}
                      />
                    ) : null}
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground"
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
                  </span>
                }
              >
                {server.error ? (
                  <ExpandableText className="pt-2 text-xs text-destructive">
                    {server.error}
                  </ExpandableText>
                ) : null}
              </SettingsRow>
            )
          })}
        </SettingsCard>
      )}
    </SettingsSection>
  )
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}
