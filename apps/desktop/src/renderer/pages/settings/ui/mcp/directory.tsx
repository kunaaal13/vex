import type { McpDirectoryEntry } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { FEATURED_MCP_SERVERS } from "@kriyabot/tools/mcp-directory"
import { useQuery } from "@tanstack/react-query"
import { type ReactNode, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value"
import { LogoTile, ServiceLogo } from "@/shared/ui/brand-logo"
import { Empty, EmptyDescription, EmptyIcon } from "@/shared/ui/empty"
import { Loader2, Plus, Search } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"

const SEARCH_DELAY_MS = 400

/** Featured vendor servers, or registry search results while the user searches. */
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

  // Connected servers sit in the list above, so the shelves only offer what is left.
  const featured = FEATURED_MCP_SERVERS.filter(
    (entry) =>
      !connectedUrls.has(entry.url) &&
      `${entry.title} ${entry.publisher} ${entry.description}`.toLowerCase().includes(needle),
  )

  const shelves = SHELVES.flatMap((shelf) => {
    const entries = featured.filter((entry) => entry.category === shelf.id)

    return entries.length > 0 ? [{ id: shelf.id, title: shelf.title, entries }] : []
  })

  return (
    <section className="grid gap-4" aria-labelledby="mcp-directory">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h3 id="mcp-directory" className="text-sm font-medium">
            Directory
          </h3>
          <p className="text-xs text-muted-foreground">
            Official connectors from their vendors. Search also looks in the public MCP Registry.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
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
      </div>

      {shelves.map((shelf) => (
        <Shelf key={shelf.id} title={shelf.title}>
          {shelf.entries.map((entry) => (
            <DirectoryRow key={entry.id} entry={entry} busy={busyId === entry.id} onPick={onPick} />
          ))}
        </Shelf>
      ))}
      {trimmed && shelves.length === 0 && trimmed.length < 2 ? (
        <p className="px-1 text-xs text-muted-foreground">No featured connector matches.</p>
      ) : null}

      {trimmed.length >= 2 ? (
        <div className="grid gap-3">
          <div className="flex items-center gap-2">
            <h4 className="text-xs font-medium text-muted-foreground">MCP Registry</h4>
            {searching ? (
              <Loader2 className="size-3 animate-spin text-muted-foreground" aria-hidden="true" />
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Anyone can publish to the registry. Connect only what you trust the publisher of.
          </p>
          {searchError ? <p className="text-sm text-destructive">{searchError}</p> : null}
          {results?.length === 0 && !searching ? (
            <Empty bordered className="gap-3 p-6 md:p-8">
              <EmptyIcon>
                <Search />
              </EmptyIcon>
              <EmptyDescription className="text-xs">
                No remote servers match “{trimmed}”. Try another name, or add it as a custom
                connector.
              </EmptyDescription>
            </Empty>
          ) : null}
          {results && results.length > 0 ? (
            <div className="grid grid-cols-1 gap-x-2 sm:grid-cols-2">
              {results.flatMap((entry) =>
                connectedUrls.has(entry.url)
                  ? []
                  : [
                      <DirectoryRow
                        key={`${entry.publisher}:${entry.url}`}
                        entry={entry}
                        busy={busyId === entry.id}
                        onPick={onPick}
                      />,
                    ],
              )}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

/** The directory's shelves, in order. */
const SHELVES: { id: NonNullable<McpDirectoryEntry["category"]>; title: string }[] = [
  { id: "popular", title: "Popular" },
  { id: "developer", title: "Developer tools" },
  { id: "productivity", title: "Productivity" },
  { id: "notes", title: "Notes and knowledge" },
  { id: "meetings", title: "Meeting notes" },
  { id: "research", title: "Web research" },
  { id: "cloudflare", title: "Cloudflare" },
]

/** One labelled shelf of directory rows, two columns wide. */
function Shelf({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-1" aria-label={title}>
      <h3 className="px-3 text-md font-medium text-foreground">{title}</h3>
      <div className="grid grid-cols-1 gap-x-2 sm:grid-cols-2">{children}</div>
    </section>
  )
}

/** A directory server as a compact row: logo, name, one line on what it does, and a ＋. */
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
      className="group flex w-full min-w-0 cursor-pointer items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors outline-none hover:bg-sidebar-accent focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-wait"
    >
      <LogoTile className="size-9 rounded-[10px]">
        <ServiceLogo name={entry.title} url={entry.url} />
      </LogoTile>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-md font-medium">{entry.title}</span>
        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
          {entry.description || "No description."}
        </span>
      </span>
      {busy ? (
        <Loader2
          className="size-4 shrink-0 animate-spin text-muted-foreground"
          aria-hidden="true"
        />
      ) : (
        <Plus
          className="size-5 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground"
          aria-hidden="true"
        />
      )}
    </button>
  )
}

/** How a directory server signs in, as its row says on hover. */
const AUTH_LABEL: Record<McpDirectoryEntry["auth"], string> = {
  none: "No sign-in",
  token: "Needs a token",
  oauth: "Sign in on connect",
}
