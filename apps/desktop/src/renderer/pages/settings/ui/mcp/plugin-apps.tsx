import { useQuery } from "@tanstack/react-query"
import type { PluginRow } from "@vex/core/plugins/schema"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value"
import { useAlert } from "@/shared/ui/alert"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

import { ObsidianPlugin } from "./obsidian-vaults"

const PAGE_SIZE = 24
const FEATURED = ["gmail", "googlecalendar", "googledrive", "slack", "github", "linear", "notion"]
const featureOrder = new Map(FEATURED.map((slug, position) => [slug, position]))

/** Browse or search the Apps catalog, with connection states and actions in one place. */
export function PluginApps({ query }: { query: string }) {
  const { userId, actions } = useHubActions()
  const text = query.trim()
  const settled = useDebouncedValue(text, 250)
  const searching = text !== ""
  const catalog = useQuery({ ...hubQueries.plugins(userId), enabled: !searching })
  const matches = useQuery(hubQueries.pluginSearch(userId, settled))
  const alert = useAlert()

  const connect = useActionMutation({
    mutationFn: async (id: string) => {
      const answer = await actions.connectPlugin(id)

      window.location.assign(answer.redirectUrl)
    },
    loadingMessage: "Opening sign-in…",
    errorMessage: "Could not start the connection",
  })
  const disconnect = useActionMutation({
    mutationFn: actions.disconnectPlugin,
    loadingMessage: "Disconnecting…",
    successMessage: "Disconnected",
    errorMessage: "Could not disconnect",
  })

  const busy = connect.isPending || disconnect.isPending
  const searchReady = searching && settled === text
  const loadError = searching ? (searchReady ? matches.error : null) : catalog.error
  const loading = searching ? !searchReady || matches.isPending : catalog.isPending
  const localMatches = catalog.data?.filter((row) =>
    row.label.toLowerCase().includes(text.toLowerCase()),
  )
  const rows = searching ? ((searchReady ? matches.data : undefined) ?? localMatches) : catalog.data
  const yourApps: PluginRow[] = []
  const available: PluginRow[] = []
  const showObsidian = "obsidian local vault notes markdown".includes(text.toLowerCase())

  for (const row of rows ?? []) {
    if (row.state === "connected" || row.state === "sign-in-started") yourApps.push(row)
    else if (row.id !== "obsidian" && (row.state !== "unavailable" || searching))
      available.push(row)
  }

  available.sort((a, b) => {
    const rank =
      (featureOrder.get(a.id) ?? FEATURED.length) - (featureOrder.get(b.id) ?? FEATURED.length)

    return rank || a.label.localeCompare(b.label)
  })

  const hasRows = showObsidian || yourApps.length + available.length > 0

  async function remove(row: PluginRow) {
    const confirmed = await alert.confirm({
      title: `Disconnect ${row.label}?`,
      description: "Bots lose access to this account until you reconnect.",
      destructive: true,
      confirmLabel: "Disconnect app",
    })

    if (confirmed) disconnect.mutate(row.id)
  }

  function appRow(row: PluginRow) {
    return (
      <SettingsRow
        key={row.id}
        density="compact"
        title={row.label}
        logo={
          <ServiceLogo
            name={row.label}
            fallback={<span aria-hidden="true">{row.label.slice(0, 1)}</span>}
          />
        }
        description={row.state === "unavailable" ? row.hint : undefined}
        status={<AppStatus row={row} />}
        control={
          <>
            {row.state === "connectable" || row.state === "sign-in-started" ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={`${appAction(row)} ${row.label}`}
                onClick={() => connect.mutate(row.id)}
              >
                {appAction(row)}
              </Button>
            ) : null}
            {row.state === "connected" ? (
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={`Disconnect ${row.label}`}
                onClick={() => void remove(row)}
              >
                Disconnect
              </Button>
            ) : null}
          </>
        }
      />
    )
  }

  return (
    <section aria-label="Apps">
      {yourApps.length ? (
        <SettingsSection title="Your apps">
          <SettingsCard>{yourApps.map(appRow)}</SettingsCard>
        </SettingsSection>
      ) : null}
      <SettingsSection title={searching ? "Apps" : "Browse apps"}>
        {loadError ? (
          <ErrorState
            className="py-2"
            message={searching ? "Couldn't search apps." : "Couldn't load apps."}
            onRetry={() => void (searching ? matches.refetch() : catalog.refetch())}
          />
        ) : null}
        {loading ? (
          <LoadingState className="py-2">
            {searching ? "Searching apps…" : "Loading apps…"}
          </LoadingState>
        ) : null}
        {showObsidian || available.length ? (
          <AvailableApps
            key={text}
            rows={available}
            showObsidian={showObsidian}
            renderRow={appRow}
          />
        ) : null}
        {!loading && !loadError && !hasRows ? (
          <EmptyState
            className="py-2"
            title={searching ? "No apps match your search." : "No apps available."}
          />
        ) : null}
      </SettingsSection>
    </section>
  )
}

function AvailableApps({
  rows,
  showObsidian,
  renderRow,
}: {
  rows: PluginRow[]
  showObsidian: boolean
  renderRow: (row: PluginRow) => React.ReactNode
}) {
  const [limit, setLimit] = useState(PAGE_SIZE)

  return (
    <>
      <SettingsCard>
        {showObsidian ? <ObsidianPlugin /> : null}
        {rows.slice(0, limit).map(renderRow)}
      </SettingsCard>
      {rows.length > limit ? (
        <Button
          variant="outline"
          size="sm"
          className="mt-2 self-start"
          onClick={() => setLimit((count) => count + PAGE_SIZE)}
        >
          Show more apps
        </Button>
      ) : null}
    </>
  )
}

function appAction(row: PluginRow): string {
  if (row.state === "sign-in-started") return "Retry"

  if (row.reconnect) return "Reconnect"

  return row.group === "api-key" ? "Add key" : "Connect"
}

function AppStatus({ row }: { row: PluginRow }) {
  const { state, reconnect } = row

  if (state === "connected") return <SettingsStatus tone="success">Connected</SettingsStatus>

  if (state === "ready") return <SettingsStatus>No account needed</SettingsStatus>

  if (state === "sign-in-started")
    return <SettingsStatus tone="warning">Finish in your browser</SettingsStatus>

  if (reconnect) return <SettingsStatus tone="warning">Connection ended</SettingsStatus>

  if (state === "unavailable") return <SettingsStatus>Unavailable</SettingsStatus>

  return null
}
