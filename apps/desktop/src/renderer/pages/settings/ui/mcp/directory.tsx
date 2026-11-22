import { useQuery } from "@tanstack/react-query"
import { FEATURED_MCP_SERVERS } from "@vex/core/connectors/mcp/directory"
import type { McpDirectoryEntry } from "@vex/core/connectors/mcp/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { type ReactNode, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { Loader2, Plus } from "@/shared/ui/icons"
import { SettingsCard, SettingsLogo, SettingsSection } from "@/shared/ui/settings-panel"
import { EmptyState, LoadingState } from "@/shared/ui/state-view"

const SEARCH_DELAY_MS = 400
const FEATURED_COUNT = 9
const workspaceConnectors = new Set(["treg", "composio-connect", "executor"])
const featuredOrder = FEATURED_MCP_SERVERS.toSorted(
  (a, b) => featuredRank(a) - featuredRank(b) || a.title.localeCompare(b.title),
)

function featuredRank(entry: McpDirectoryEntry): number {
  if (workspaceConnectors.has(entry.id)) return 0

  return entry.category === "popular" ? 1 : 2
}

/** Featured vendor connectors, or registry search results while the user searches. */
export function Directory({
  query,
  connectedUrls,
  busyId,
  onPick,
  action,
}: {
  query: string
  connectedUrls: Set<string>
  busyId: string | null
  onPick: (entry: McpDirectoryEntry) => Promise<void>
  action?: ReactNode
}) {
  const { userId } = useHubActions()

  // Search waits until typing pauses, then reads the trimmed text.
  const trimmed = query.trim()
  const settled = useDebouncedValue(trimmed, SEARCH_DELAY_MS)

  const search = useQuery({
    ...hubQueries.mcpDirectory(userId, settled),
    enabled: settled.length >= 2,
  })
  const [showAll, setShowAll] = useState(false)

  const current = settled === trimmed && trimmed.length >= 2
  const searching = trimmed.length >= 2 && (!current || search.isPending)
  const results = current ? (search.data ?? null) : null
  const searchError = current && search.error ? errorMessage(search.error, "Search failed") : null
  const needle = trimmed.toLowerCase()

  const featured = featuredOrder.filter(
    (entry) =>
      !connectedUrls.has(entry.url) &&
      `${entry.title} ${entry.publisher} ${entry.description}`.toLowerCase().includes(needle),
  )
  const visible = trimmed || showAll ? featured : featured.slice(0, FEATURED_COUNT)
  const listed = new Set(featured.map((entry) => entry.url))
  const found =
    results?.filter((entry) => !connectedUrls.has(entry.url) && !listed.has(entry.url)) ?? []

  return (
    <SettingsSection title={trimmed ? "Connectors" : "Available connectors"} action={action}>
      {visible.length > 0 ? (
        <SettingsCard>
          {visible.map((entry) => (
            <DirectoryRow key={entry.id} entry={entry} busy={busyId === entry.id} onPick={onPick} />
          ))}
        </SettingsCard>
      ) : null}
      {!trimmed && featured.length > FEATURED_COUNT ? (
        <Button
          variant="ghost"
          size="sm"
          className="self-start"
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll ? "Show fewer connectors" : "Show all connectors"}
        </Button>
      ) : null}

      {searching ? <LoadingState className="py-2">Searching connectors…</LoadingState> : null}
      {searchError ? (
        <p role="alert" className="text-xs text-destructive">
          {searchError}
        </p>
      ) : null}
      {trimmed && !visible.length && !found.length && !searching && !searchError ? (
        <EmptyState className="py-2" title="No connectors match your search." />
      ) : null}
      {found.length > 0 ? (
        <div className="grid gap-2 pt-2">
          <h3 className="text-xs font-medium text-muted-foreground">MCP Registry</h3>
          <p className="text-xs text-muted-foreground">
            Anyone can publish here. Connect only to publishers you trust.
          </p>
          <SettingsCard>
            {found.map((entry) => (
              <DirectoryRow
                key={`${entry.publisher}:${entry.url}`}
                entry={entry}
                busy={busyId === entry.id}
                onPick={onPick}
              />
            ))}
          </SettingsCard>
        </div>
      ) : null}
    </SettingsSection>
  )
}

/** A directory connector: logo, name, one line on what it does, and one way to add it. */
function DirectoryRow({
  entry,
  busy,
  onPick,
}: {
  entry: McpDirectoryEntry
  busy: boolean
  onPick: (entry: McpDirectoryEntry) => Promise<void>
}) {
  const auth = AUTH_LABEL[entry.auth]
  const skillCount = entry.skills?.names.length ?? 0
  const skillWord = skillCount === 1 ? "skill" : "skills"
  const skillNote = skillCount > 0 ? ` · adds ${skillCount} ${skillWord} to your library` : ""

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void onPick(entry)}
      aria-label={`Connect ${entry.title}`}
      title={`${entry.description || entry.title} · ${auth}${skillNote}`}
      className="group flex min-h-12 w-full min-w-0 cursor-pointer items-center gap-3 px-3 py-2.5 text-start transition-colors outline-none hover:bg-hover focus-visible:focus-ring-inset disabled:cursor-wait"
    >
      <SettingsLogo>
        <ServiceLogo
          name={entry.title}
          url={entry.url}
          fallback={<span aria-hidden="true">{entry.title.slice(0, 1).toUpperCase()}</span>}
        />
      </SettingsLogo>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-md font-medium text-foreground">{entry.title}</span>
        <span className="truncate text-xs text-muted-foreground">{entry.description || auth}</span>
      </span>
      {busy ? (
        <Loader2
          className="size-4 shrink-0 animate-spin text-muted-foreground"
          aria-hidden="true"
        />
      ) : (
        <Plus
          className="size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      )}
    </button>
  )
}

/** How a directory connector signs in, as its row says on hover. */
const AUTH_LABEL: Record<McpDirectoryEntry["auth"], string> = {
  none: "No sign-in",
  token: "Needs a token",
  oauth: "Sign in on connect",
}
