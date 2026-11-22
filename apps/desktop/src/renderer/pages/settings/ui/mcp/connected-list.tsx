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
import { MoreHorizontal, Unplug } from "@/shared/ui/icons"
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from "@/shared/ui/settings-panel"
import { IconTooltip } from "@/shared/ui/tooltip"

const STATE_TEXT = new Map([
  ["ready", "Connected"],
  ["authenticating", "Needs sign-in"],
  ["connecting", "Connecting"],
  ["discovering", "Connecting"],
  ["failed", "Failed"],
])

/** How a server's state reads: successful once it works, a warning while it waits on the person. */
const STATE_TONE = new Map<string, "success" | "warning" | "muted">([
  ["ready", "success"],
  ["authenticating", "warning"],
  ["failed", "warning"],
])

/** The user's connected servers, each with its state, sign-in and disconnect. */
export function ConnectedList({
  servers,
  onSignIn,
  signingIn,
  onRemove,
}: {
  servers: McpServerSummary[]
  onSignIn: (server: McpServerSummary) => void
  signingIn: string | null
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
      confirmLabel: "Disconnect connector",
    })

    if (!disconnect) return

    disconnectRequest.mutate(server.id)
  }

  return (
    <SettingsSection title="Your connectors">
      <SettingsCard>
        {servers.map((server) => {
          const known = FEATURED_MCP_SERVERS.find((entry) => entry.url === server.url)
          const name = known?.title ?? server.name

          return (
            <SettingsRow
              key={server.id}
              density="compact"
              logo={
                <ServiceLogo
                  name={name}
                  url={server.url}
                  fallback={<span aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>}
                />
              }
              title={name}
              description={known ? undefined : hostOf(server.url)}
              status={
                <SettingsStatus tone={STATE_TONE.get(server.state) ?? "muted"}>
                  {STATE_TEXT.get(server.state) ?? server.state}
                </SettingsStatus>
              }
              control={
                <span className="flex items-center gap-2">
                  {server.authUrl ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={signingIn === server.name}
                      onClick={() => onSignIn(server)}
                    >
                      {signingIn === server.name ? "Connecting…" : "Sign in"}
                    </Button>
                  ) : null}
                  <DropdownMenu>
                    <IconTooltip label={`More for ${server.name}`}>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            className="rounded-md text-muted-foreground"
                          />
                        }
                      >
                        <MoreHorizontal aria-hidden="true" />
                      </DropdownMenuTrigger>
                    </IconTooltip>
                    <DropdownMenuContent align="end" className="w-44">
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => void onDisconnect(server)}
                      >
                        <Unplug aria-hidden="true" />
                        Disconnect…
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
