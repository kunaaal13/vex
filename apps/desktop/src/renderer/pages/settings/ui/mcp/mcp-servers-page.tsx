import { useQuery } from "@tanstack/react-query"
import type { ConnectMcpServerInput, McpDirectoryEntry } from "@vex/core/connectors/mcp/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { Plus } from "@/shared/ui/icons"

import { SettingsHeader } from "../settings-layout"
import { ConnectedList } from "./connected-list"
import { type CustomDraft, CustomServerDialog } from "./custom-server-dialog"
import { Directory } from "./directory"
import { PluginList } from "./plugin-list"

/** MCP servers: the user's connections, a directory to add common ones, and a custom form. */
export function McpServersPage() {
  const { userId, actions } = useHubActions()
  const servers = useQuery(hubQueries.mcpServers(userId))
  const plugins = useQuery(hubQueries.plugins(userId))
  const [pluginQuery, setPluginQuery] = useState("")
  // Composio answers the search itself, so the catalog costs one request per settled query.
  const settledQuery = useDebouncedValue(pluginQuery.trim(), 250)
  const pluginMatches = useQuery(hubQueries.pluginSearch(userId, settledQuery))

  const connection = useActionMutation({
    mutationFn: connect,
    loadingMessage: "Connecting…",
    successMessage: "Connection requested",
    errorMessage: "Could not connect",
  })

  const [draft, setDraft] = useState<CustomDraft>(null)

  const busyId = connection.isPending ? connection.variables.name : null
  const ownServers = (servers.data ?? []).filter((server) => !server.plugin)
  const connectedUrls = new Set(servers.data?.map((server) => server.url))

  async function connect(input: ConnectMcpServerInput) {
    const server = await actions.connectMcpServer(input)

    // OAuth servers hand back a sign-in page; the hub finishes the connection on the way back.
    if (server.authUrl) window.location.assign(server.authUrl)
  }

  async function onPick(entry: McpDirectoryEntry) {
    if (entry.auth === "token") {
      const tokenDraft: NonNullable<CustomDraft> = { name: entry.id, url: entry.url }

      if (entry.tokenHint) tokenDraft.tokenHint = entry.tokenHint

      setDraft(tokenDraft)

      return
    }

    connection.mutate({ name: entry.id, url: entry.url })
  }

  return (
    <>
      <SettingsHeader
        title="Plugins"
        description="Apps and connectors your bots can use. An app is a service you sign in to once; a connector adds one service's tools and asks for nothing else."
      />
      {servers.error ? (
        <p role="alert" className="text-md text-destructive">
          {errorMessage(servers.error, "Could not load servers.")}
        </p>
      ) : null}
      {servers.isPending ? (
        <Delayed>
          <p className="text-md text-muted-foreground">Loading…</p>
        </Delayed>
      ) : null}
      <div>
        {plugins.error ? (
          <p role="alert" className="text-md text-destructive">
            {errorMessage(plugins.error, "Could not load plugins.")}
          </p>
        ) : null}
        <PluginList
          rows={plugins.data ?? []}
          found={settledQuery === pluginQuery.trim() ? pluginMatches.data : undefined}
          query={pluginQuery}
          searching={settledQuery !== pluginQuery.trim() || pluginMatches.isFetching}
          searchFailed={settledQuery === pluginQuery.trim() && pluginMatches.isError}
          onQueryChange={setPluginQuery}
          onConnect={actions.connectPlugin}
          onDisconnect={actions.disconnectPlugin}
        >
          <ConnectedList
            servers={servers.data ? ownServers : null}
            onRemove={actions.disconnectMcpServer}
          />
        </PluginList>
        <Directory connectedUrls={connectedUrls} busyId={busyId} onPick={onPick} />
      </div>
      <details className="group not-first:mt-6">
        <summary className="flex min-h-7 cursor-pointer list-none items-center text-sm font-medium text-foreground outline-none focus-visible:focus-ring">
          Custom connector
        </summary>
        <Button variant="outline" className="mt-3" onClick={() => setDraft({ name: "", url: "" })}>
          <Plus aria-hidden="true" /> Custom connector
        </Button>
      </details>
      <CustomServerDialog
        key={draft ? `${draft.name}:${draft.url}` : "closed"}
        draft={draft}
        onClose={() => setDraft(null)}
        onConnect={connect}
      />
    </>
  )
}
