import type { McpServerSummary } from "@kriyabot/protocol/hub-socket"
import { FEATURED_MCP_SERVERS } from "@kriyabot/tools/mcp-directory"
import { cn } from "cn"
import { LogIn, MoreHorizontal, Plug, Unplug } from "lucide-react"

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
import { Empty, EmptyDescription, EmptyIcon, EmptyTitle } from "@/shared/ui/empty"
import { ExpandableText } from "@/shared/ui/expandable-text"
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
    loadingMessage: "Disconnecting server…",
    successMessage: "Server disconnected",
    errorMessage: "Could not disconnect server",
  })

  async function onDisconnect(server: McpServerSummary) {
    const disconnect = await alert.confirm({
      title: `Disconnect ${server.name}?`,
      description: "Bots that use it lose its tools until you connect it again.",
      destructive: true,
      confirmLabel: "Disconnect server",
    })

    if (!disconnect) return

    disconnectRequest.mutate(server.id)
  }

  if (servers === null) return null

  return (
    <section className="grid gap-2" aria-labelledby="mcp-connected">
      <h3 id="mcp-connected" className="px-3 text-md font-medium">
        Your servers
      </h3>
      {servers.length === 0 ? (
        <Empty bordered className="gap-3 p-6 md:p-8">
          <EmptyIcon>
            <Plug />
          </EmptyIcon>
          <EmptyTitle className="text-sm">No servers connected</EmptyTitle>
          <EmptyDescription className="text-xs">
            Pick one from the shelves below, or add a custom server by its URL.
          </EmptyDescription>
        </Empty>
      ) : (
        <CatalogGrid className="items-start gap-3">
          {servers.map((server) => {
            const known = FEATURED_MCP_SERVERS.find((entry) => entry.url === server.url)
            const tone = STATE_TONE.get(server.state) ?? "neutral"

            return (
              <CatalogCard
                key={server.id}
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
    </section>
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
