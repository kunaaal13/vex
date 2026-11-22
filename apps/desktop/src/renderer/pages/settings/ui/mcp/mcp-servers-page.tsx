import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import {
  COMPOSIO_CONNECT_NAME,
  COMPOSIO_CONNECT_URL,
  EXECUTOR_MCP_URL,
  FEATURED_MCP_SERVERS,
  TREG_MCP_URL,
} from "@vex/core/connectors/mcp/directory"
import type {
  ConnectMcpServerInput,
  McpDirectoryEntry,
  McpServerSummary,
} from "@vex/core/connectors/mcp/schema"
import { nativeConnectorOf } from "@vex/core/connectors/native/catalog"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { Button } from "@/shared/ui/button"
import { Plus, Search } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { PageHeader } from "@/shared/ui/page-header"
import { SettingsCard, SettingsRow } from "@/shared/ui/settings-panel"
import { ErrorState, LoadingState } from "@/shared/ui/state-view"

import { ConnectedList } from "./connected-list"
import { type CustomDraft, CustomServerDialog } from "./custom-server-dialog"
import { Directory } from "./directory"
import { ObsidianSection } from "./obsidian-vaults"
import { PluginApps } from "./plugin-apps"

const creditDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
})
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" })

/** Apps and custom connectors have distinct browsing and connection flows. */
export function McpServersPage({
  tab,
  initialSearch,
}: {
  tab: "apps" | "connectors"
  initialSearch: string
}) {
  const [query, setQuery] = useState(initialSearch)
  const text = query.trim()
  const searching = text !== ""

  return (
    <>
      <PageHeader title="Plugins" description="Connect apps and tools your bots can use." />
      <nav aria-label="Plugin sections" className="mb-5 flex gap-2">
        <Button
          variant={tab === "apps" ? "default" : "ghost"}
          size="sm"
          render={
            <Link
              to="/settings/mcp"
              search={(current) => ({ toolkit: current.toolkit })}
              aria-current={tab === "apps" ? "page" : undefined}
            />
          }
        >
          Apps
        </Button>
        <Button
          variant={tab === "connectors" ? "default" : "ghost"}
          size="sm"
          render={
            <Link
              to="/settings/mcp"
              search={(current) => ({ tab: "connectors", toolkit: current.toolkit })}
              aria-current={tab === "connectors" ? "page" : undefined}
            />
          }
        >
          Connectors
        </Button>
      </nav>
      <div className="relative mb-5">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Search apps and connectors"
          placeholder="Search apps and connectors"
          className="pl-9"
          value={query}
          maxLength={64}
          onChange={(event) => setQuery(event.currentTarget.value)}
        />
      </div>
      {!searching ? <ConnectorCredit /> : null}
      {tab === "apps" || searching ? <PluginApps query={text} /> : null}
      {tab === "connectors" || searching ? <Connectors query={text} /> : null}
    </>
  )
}

function ConnectorCredit() {
  const { userId } = useHubActions()
  const balance = useQuery(hubQueries.connectorCredit(userId))

  if (!balance.data) {
    if (!balance.isError) return null

    return (
      <ErrorState
        message="Couldn't load included connector credit."
        onRetry={() => void balance.refetch()}
        retrying={balance.isFetching}
      />
    )
  }

  const credit = balance.data
  const centsLeft = Math.floor(credit.remainingMicrodollars / 10_000)
  const remaining = dollars.format(centsLeft / 100)
  const limit = dollars.format(credit.limitMicrodollars / 1_000_000)
  const description = credit.paused
    ? "A provider charge needs review."
    : `For eligible Treg lookups. Resets ${creditDate.format(credit.resetsAt)} (UTC).`

  return (
    <SettingsCard className="mb-5">
      <SettingsRow
        title="Included connector credit"
        description={description}
        control={
          <span className="text-sm tabular-nums">
            {credit.paused ? "Paused" : `${remaining} of ${limit} left`}
          </span>
        }
      />
    </SettingsCard>
  )
}

function Connectors({ query }: { query: string }) {
  const { userId, actions } = useHubActions()
  const servers = useQuery(hubQueries.mcpServers(userId))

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
  const needle = query.toLowerCase()
  const visible = ownServers.filter((server) => {
    const label =
      FEATURED_MCP_SERVERS.find((entry) => entry.url === server.url)?.title ?? server.name

    return label.toLowerCase().includes(needle)
  })
  const showObsidian = "obsidian local vault notes markdown".includes(needle)

  async function connect(input: ConnectMcpServerInput) {
    const server = await actions.connectMcpServer(input)

    // OAuth servers hand back a sign-in page; the hub finishes the connection on the way back.
    if (server.authUrl) window.location.assign(server.authUrl)
  }

  function signIn(server: McpServerSummary) {
    if (nativeConnectorOf(server.url) && server.authUrl) {
      window.location.assign(server.authUrl)

      return
    }

    connection.mutate({ name: server.name, url: server.url })
  }

  async function onPick(entry: McpDirectoryEntry) {
    if (entry.url === COMPOSIO_CONNECT_URL) {
      setDraft({ name: COMPOSIO_CONNECT_NAME, url: entry.url, workspace: "composio" })

      return
    }

    if (entry.url === TREG_MCP_URL || entry.url === EXECUTOR_MCP_URL) {
      setDraft({
        name: entry.id,
        url: entry.url,
        workspace: entry.url === TREG_MCP_URL ? "treg" : "executor",
      })

      return
    }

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
      {servers.isError ? (
        <ErrorState
          message="Couldn't load connectors."
          onRetry={() => void servers.refetch()}
          retrying={servers.isFetching}
        />
      ) : null}
      {servers.isPending ? <LoadingState>Loading connectors…</LoadingState> : null}
      {!query || visible.length > 0 ? (
        <ConnectedList
          servers={servers.data ? visible : null}
          onSignIn={signIn}
          signingIn={busyId}
          onRemove={actions.disconnectMcpServer}
        />
      ) : null}
      {showObsidian ? <ObsidianSection /> : null}
      <Directory query={query} connectedUrls={connectedUrls} busyId={busyId} onPick={onPick} />
      {!query ? (
        <Button variant="outline" className="mt-4" onClick={() => setDraft({ name: "", url: "" })}>
          <Plus aria-hidden="true" /> Add custom connector
        </Button>
      ) : null}
      <CustomServerDialog
        key={draft ? `${draft.name}:${draft.url}` : "closed"}
        draft={draft}
        onClose={() => setDraft(null)}
        onConnect={connect}
      />
    </>
  )
}
