import type { McpDirectoryEntry, McpServerSummary } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { FEATURED_MCP_SERVERS } from "@kriyabot/tools/mcp-directory"
import { cn } from "cn"
import { LogIn, Loader2, MoreHorizontal, Plug, Plus, Search, Unplug } from "lucide-react"
import { type FormEvent, type ReactNode, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { useDebouncedValue } from "@/shared/hooks/use-debounced-value"
import { formText } from "@/shared/lib/form-data"
import { useAlert } from "@/shared/ui/alert"
import { LogoTile, ServiceLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { CatalogCard, CatalogGrid } from "@/shared/ui/catalog-card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { Empty, EmptyDescription, EmptyIcon, EmptyTitle } from "@/shared/ui/empty"
import { ExpandableText } from "@/shared/ui/expandable-text"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import type { StatusTone } from "@/shared/ui/status-chip"

import { SettingsHeader } from "./settings-layout"

const SEARCH_DELAY_MS = 400

/** What the custom-server dialog opens with: blank, or a directory entry that needs a token. */
type CustomDraft = { name: string; url: string; tokenHint?: string } | null

/** MCP servers: the user's connections, a directory to add common ones, and a custom form. */
export function McpServersPage() {
  const { state, actions } = useHub()
  const [draft, setDraft] = useState<CustomDraft>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function connect(input: { name: string; url: string; bearerToken?: string }) {
    const server = await actions.connectMcpServer(input)

    // OAuth servers hand back a sign-in page; the hub finishes the connection on the way back.
    if (server.authUrl) window.location.assign(server.authUrl)
  }

  async function onPick(entry: McpDirectoryEntry) {
    if (entry.auth === "token") {
      setDraft({
        name: entry.id,
        url: entry.url,
        ...(entry.tokenHint ? { tokenHint: entry.tokenHint } : {}),
      })

      return
    }

    setBusyId(entry.id)
    setError(null)

    try {
      await connect({ name: entry.id, url: entry.url })
    } catch (cause) {
      setError(errorMessage(cause, "Could not connect"))
    } finally {
      setBusyId(null)
    }
  }

  const connectedUrls = new Set(state.mcpServers?.map((server) => server.url))

  return (
    <>
      <SettingsHeader
        karta="Help me connect a service to my bots"
        title="MCP servers"
        description="Connect a server once here, then turn it on for the bots that should use it. Servers that need an account open their own sign-in page."
        action={
          <Button variant="outline" onClick={() => setDraft({ name: "", url: "" })}>
            <Plus aria-hidden="true" /> Custom server
          </Button>
        }
      />
      <div className="grid gap-10">
        <ConnectedList servers={state.mcpServers} onRemove={actions.disconnectMcpServer} />
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <Directory connectedUrls={connectedUrls} busyId={busyId} onPick={onPick} />
      </div>
      <CustomServerDialog draft={draft} onClose={() => setDraft(null)} onConnect={connect} />
    </>
  )
}

const STATE_TEXT: Record<string, string> = {
  ready: "Connected",
  authenticating: "Needs sign-in",
  connecting: "Connecting",
  discovering: "Connecting",
  failed: "Failed",
}

/** How a server's state colours its status dot. */
const STATE_TONE: Record<string, StatusTone> = {
  ready: "success",
  authenticating: "warning",
  connecting: "running",
  discovering: "running",
  failed: "failure",
}

/** A ready server's status, with its tool count. */
function stateLabel(server: McpServerSummary): string {
  const label = STATE_TEXT[server.state] ?? server.state

  if (server.state !== "ready") return label

  return `${label} · ${server.toolCount} tool${server.toolCount === 1 ? "" : "s"}`
}

function ConnectedList({
  servers,
  onRemove,
}: {
  servers: McpServerSummary[] | null
  onRemove: (serverId: string) => Promise<void>
}) {
  const alert = useAlert()

  async function onDisconnect(server: McpServerSummary) {
    const disconnect = await alert.confirm({
      title: `Disconnect ${server.name}?`,
      description: "Bots that use it lose its tools until you connect it again.",
      destructive: true,
      confirmLabel: "Disconnect server",
    })

    if (!disconnect) return

    await onRemove(server.id)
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
            const tone = STATE_TONE[server.state] ?? "neutral"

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
const STATE_DOT: Record<string, string> = {
  success: "bg-success",
  warning: "bg-warning",
  running: "bg-info",
  failure: "bg-destructive",
  neutral: "bg-muted-foreground",
}

function hostOf(url: string): string {
  try {
    return new URL(url).host
  } catch {
    return url
  }
}

interface SearchOutcome {
  query: string
  results: McpDirectoryEntry[]
  error?: string
}

/** Featured vendor servers, or registry search results while the user searches. */
function Directory({
  connectedUrls,
  busyId,
  onPick,
}: {
  connectedUrls: Set<string>
  busyId: string | null
  onPick: (entry: McpDirectoryEntry) => Promise<void>
}) {
  const { actions } = useHub()
  const [query, setQuery] = useState("")
  // The last finished search, tagged with its query: a reply for an older query is never shown.
  const [search, setSearch] = useState<SearchOutcome | null>(null)
  const trimmed = query.trim()
  const current = search?.query === trimmed ? search : null
  const searching = trimmed.length >= 2 && !current
  const results = current?.results ?? null
  const searchError = current?.error ?? null
  // Searches once typing pauses, not on every keystroke.
  const settled = useDebouncedValue(trimmed, SEARCH_DELAY_MS)

  useEffect(() => {
    if (settled.length < 2) return

    actions
      .searchMcpDirectory(settled)
      .then((found) => {
        setSearch({ query: settled, results: found })

        return found
      })
      .catch((cause: unknown) => {
        setSearch({ query: settled, results: [], error: errorMessage(cause, "Search failed") })
      })
  }, [settled, actions])

  const needle = trimmed.toLowerCase()
  // Connected servers sit in the list above, so the shelves only offer what is left.
  const featured = FEATURED_MCP_SERVERS.filter(
    (entry) =>
      !connectedUrls.has(entry.url) &&
      `${entry.title} ${entry.publisher} ${entry.description}`.toLowerCase().includes(needle),
  )
  const shelves = SHELVES.map((shelf) => ({
    ...shelf,
    entries: featured.filter((entry) => entry.category === shelf.id),
  })).filter((shelf) => shelf.entries.length > 0)

  return (
    <section className="grid gap-4" aria-labelledby="mcp-directory">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid gap-1">
          <h3 id="mcp-directory" className="text-sm font-medium">
            Directory
          </h3>
          <p className="text-xs text-muted-foreground">
            Official servers from their vendors. Search also looks in the public MCP Registry.
          </p>
        </div>
        <div className="relative w-full sm:w-64">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            type="search"
            aria-label="Search MCP servers"
            placeholder="Search servers"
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
        <p className="px-1 text-xs text-muted-foreground">No featured server matches.</p>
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
            Anyone can publish to the registry. Connect only servers whose publisher you trust.
          </p>
          {searchError ? <p className="text-sm text-destructive">{searchError}</p> : null}
          {results?.length === 0 && !searching ? (
            <Empty bordered className="gap-3 p-6 md:p-8">
              <EmptyIcon>
                <Search />
              </EmptyIcon>
              <EmptyDescription className="text-xs">
                No remote servers match “{trimmed}”. Try another name, or add it as a custom server.
              </EmptyDescription>
            </Empty>
          ) : null}
          {results && results.length > 0 ? (
            <div className="grid grid-cols-1 gap-x-2 sm:grid-cols-2">
              {results
                .filter((entry) => !connectedUrls.has(entry.url))
                .map((entry) => (
                  <DirectoryRow
                    key={`${entry.publisher}:${entry.url}`}
                    entry={entry}
                    busy={busyId === entry.id}
                    onPick={onPick}
                  />
                ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

/** The directory's shelves, in order, after Synara's connector shelves. */
const SHELVES: { id: NonNullable<McpDirectoryEntry["category"]>; title: string }[] = [
  { id: "popular", title: "Popular" },
  { id: "developer", title: "Developer tools" },
  { id: "productivity", title: "Productivity" },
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
  const auth = AUTH_LABEL[entry.auth] ?? "Sign-in"

  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void onPick(entry)}
      aria-label={`Connect ${entry.title}`}
      title={`${entry.description || entry.title} · ${auth}`}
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
const AUTH_LABEL: Record<string, string> = {
  none: "No sign-in",
  token: "Needs a token",
  oauth: "Sign in on connect",
}

function CustomServerDialog({
  draft,
  onClose,
  onConnect,
}: {
  draft: CustomDraft
  onClose: () => void
  onConnect: (input: { name: string; url: string; bearerToken?: string }) => Promise<void>
}) {
  const [error, setError] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)
    const bearerToken = formText(form, "token")

    setConnecting(true)
    setError(null)

    try {
      await onConnect({
        name: formText(form, "name"),
        url: formText(form, "url"),
        ...(bearerToken ? { bearerToken } : {}),
      })
      onClose()
    } catch (cause) {
      setError(errorMessage(cause, "Could not connect"))
    } finally {
      setConnecting(false)
    }
  }

  return (
    <Dialog
      open={draft !== null}
      onOpenChange={(open) => {
        if (!open) {
          setError(null)
          onClose()
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{draft?.name ? `Connect ${draft.name}` : "Custom MCP server"}</DialogTitle>
          <DialogDescription>
            Any remote MCP server over streamable HTTP. Leave the token empty for servers that sign
            you in themselves.
          </DialogDescription>
        </DialogHeader>
        <form
          key={draft ? `${draft.name}:${draft.url}` : "closed"}
          className="grid gap-4"
          onSubmit={(event) => void onSubmit(event)}
        >
          <div className="grid gap-2">
            <Label htmlFor="mcp-name">Name</Label>
            <Input
              id="mcp-name"
              name="name"
              placeholder="my-server"
              defaultValue={draft?.name}
              required
            />
            <p className="text-xs text-muted-foreground">Lowercase letters, digits and dashes.</p>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="mcp-url">URL</Label>
            <Input
              id="mcp-url"
              name="url"
              type="url"
              placeholder="https://example.com/mcp"
              defaultValue={draft?.url}
              required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="mcp-token">
              Bearer token{" "}
              {draft?.tokenHint ? "" : <span className="text-muted-foreground">(optional)</span>}
            </Label>
            <Input
              id="mcp-token"
              name="token"
              type="password"
              autoComplete="off"
              required={Boolean(draft?.tokenHint)}
            />
            {draft?.tokenHint ? (
              <p className="text-xs text-muted-foreground">{draft.tokenHint}</p>
            ) : null}
          </div>
          {error ? (
            <p className="text-sm text-destructive" role="alert">
              {error}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="submit" disabled={connecting}>
              {connecting ? "Connecting…" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
