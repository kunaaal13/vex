import type { ConnectMcpServerInput, McpDirectoryEntry } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"
import { Plus } from "lucide-react"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"

import { SettingsHeader } from "../settings-layout"
import { ConnectedList } from "./connected-list"
import { type CustomDraft, CustomServerDialog } from "./custom-server-dialog"
import { Directory } from "./directory"

/** MCP servers: the user's connections, a directory to add common ones, and a custom form. */
export function McpServersPage() {
  const { userId, actions } = useHubActions()
  const servers = useQuery(hubQueries.mcpServers(userId))

  const connection = useActionMutation({
    mutationFn: connect,
    loadingMessage: "Connecting server…",
    successMessage: "Connection requested",
    errorMessage: "Could not connect server",
  })

  const [draft, setDraft] = useState<CustomDraft>(null)

  const busyId = connection.isPending ? connection.variables.name : null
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
        title="MCP servers"
        description="Connect a server once here, then turn it on for the bots that should use it. Servers that need an account open their own sign-in page."
        action={
          <Button variant="outline" onClick={() => setDraft({ name: "", url: "" })}>
            <Plus aria-hidden="true" /> Custom server
          </Button>
        }
      />
      {servers.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(servers.error, "Could not load servers.")}
        </p>
      ) : null}
      <div className="grid gap-10">
        <ConnectedList servers={servers.data ?? null} onRemove={actions.disconnectMcpServer} />
        <Directory connectedUrls={connectedUrls} busyId={busyId} onPick={onPick} />
      </div>
      <CustomServerDialog
        key={draft ? `${draft.name}:${draft.url}` : "closed"}
        draft={draft}
        onClose={() => setDraft(null)}
        onConnect={connect}
      />
    </>
  )
}
