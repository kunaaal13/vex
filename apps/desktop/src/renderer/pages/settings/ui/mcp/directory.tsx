import { useQuery } from "@tanstack/react-query"
import { FEATURED_MCP_SERVERS } from "@vex/core/connectors/mcp/directory"
import type { McpDirectoryEntry } from "@vex/core/connectors/mcp/schema"
import { errorMessage } from "@vex/core/shared/errors"
import { type ReactNode, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value"
import { ServiceLogo } from "@/shared/ui/brand-logo"
import { Loader2, Plus, Search } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import {
  SettingsCard,
  SettingsEmptyState,
  SettingsLogo,
  SettingsSection,
} from "@/shared/ui/settings-panel"

const SEARCH_DELAY_MS = 400

/** Featured vendor connectors, or registry search results while the user searches. */
export function Directory({
  connectedUrls,
  busyId,
  onPick,
}: {
  connectedUrls: Set<string>
  busyId: string | null
  onPick: (entry: McpDirectoryEntry) => Promise<void>
}) {
  const { userId } = useHubActions()

  const [query, setQuery] = useState("")

  // Search waits until typing pauses, then reads the trimmed text.
  const trimmed = query.trim()
  const settled = useDebouncedValue(trimmed, SEARCH_DELAY_MS)

  const search = useQuery({
    ...hubQueries.mcpDirectory(userId, settled),
    enabled: settled.length >= 2,
  })

  const current = settled === trimmed && trimmed.length >= 2
  const searching = trimmed.length >= 2 && (!current || search.isPending)
  const results = current ? (search.data ?? null) : null
  const searchError = current && search.error ? errorMessage(search.error, "Search failed") : null
  const needle = trimmed.toLowerCase()

  // Connected connectors sit in the list above, so the shelves only offer what is left.
  const featured = FEATURED_MCP_SERVERS.filter(
    (entry) =>
      !connectedUrls.has(entry.url) &&
      `${entry.title} ${entry.publisher} ${entry.description}`.toLowerCase().includes(needle),
  )

  const shelves = SHELVES.flatMap((shelf) => {
    const entries = featured.filter((entry) => entry.category === shelf.id)

    return entries.length > 0 ? [{ id: shelf.id, title: shelf.title, entries }] : []
  })

  const found = results?.filter((entry) => !connectedUrls.has(entry.url)) ?? []

  return (
    <SettingsSection
      title="Add a connector"
      description="A connector gives bots one service's tools. Most ask you to sign in once."
    >
      <div className="relative w-full">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          aria-label="Search connectors"
          placeholder="Search connectors"
          className="pl-8"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {shelves.map((shelf) => (
        <Shelf key={shelf.id} title={shelf.title}>
          {shelf.entries.map((entry) => (
            <DirectoryRow key={entry.id} entry={entry} busy={busyId === entry.id} onPick={onPick} />
          ))}
        </Shelf>
      ))}

      {trimmed.length >= 2 ? (
        <div className="grid gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-medium text-muted-foreground">MCP Registry</h3>
            {searching ? (
              <Loader2 className="size-3 animate-spin text-muted-foreground" aria-hidden="true" />
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Anyone can publish to the registry, so connect only what you trust the publisher of.
          </p>
          {searchError ? <p className="text-xs text-destructive">{searchError}</p> : null}
          {found.length === 0 && !searching ? (
            <SettingsEmptyState>
              No connector matches “{trimmed}”. Try another name.
            </SettingsEmptyState>
          ) : null}
          {found.length > 0 ? (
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
          ) : null}
        </div>
      ) : null}
    </SettingsSection>
  )
}

/** The directory's shelves, in order. */
const SHELVES: { id: NonNullable<McpDirectoryEntry["category"]>; title: string }[] = [
  { id: "popular", title: "Popular" },
  { id: "google", title: "Google" },
  { id: "developer", title: "Developer tools" },
  { id: "productivity", title: "Productivity" },
  { id: "notes", title: "Notes and knowledge" },
  { id: "meetings", title: "Meeting notes" },
  { id: "research", title: "Web research" },
  { id: "cloudflare", title: "Cloudflare" },
]

/** One labelled shelf of directory rows. */
function Shelf({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-1.5" aria-label={title}>
      <h3 className="text-xs font-medium text-muted-foreground">{title}</h3>
      <SettingsCard>{children}</SettingsCard>
    </section>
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
      className="group flex w-full min-w-0 cursor-pointer items-center gap-3 px-4 py-3 text-left transition-colors outline-none hover:bg-hover focus-visible:focus-ring-inset disabled:cursor-wait"
    >
      <SettingsLogo>
        <ServiceLogo name={entry.title} url={entry.url} />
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
