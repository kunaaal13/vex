import type { McpDirectoryEntry, McpServerSummary } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { FEATURED_MCP_SERVERS } from "@kriyabot/tools/mcp-directory"
import { Loader2, Plus, Search } from "lucide-react"
import { type FormEvent, useEffect, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"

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

function ConnectedList({
  servers,
  onRemove,
}: {
  servers: McpServerSummary[] | null
  onRemove: (serverId: string) => Promise<void>
}) {
  return (
    <section className="grid gap-3" aria-labelledby="mcp-connected">
      <h3 id="mcp-connected" className="text-sm font-medium">
        Connected
      </h3>
      {servers?.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No servers yet. Pick one from the directory below.
        </p>
      ) : (
        <ul className="divide-y rounded-xl border">
          {servers?.map((server) => (
            <li key={server.id} className="grid gap-1 px-4 py-3">
              <div className="flex items-center justify-between gap-3">
                <span className="flex min-w-0 items-center gap-3">
                  <ServerMark title={server.name} />
                  <span className="grid min-w-0">
                    <span className="truncate text-sm font-medium">{server.name}</span>
                    <code className="truncate text-xs text-muted-foreground">{server.url}</code>
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-2">
                  <Badge variant={server.state === "ready" ? "secondary" : "outline"}>
                    {STATE_TEXT[server.state] ?? server.state}
                    {server.state === "ready" ? ` · ${server.toolCount} tools` : ""}
                  </Badge>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-muted-foreground hover:text-destructive"
                    onClick={() => void onRemove(server.id)}
                  >
                    Remove
                  </Button>
                </span>
              </div>
              {server.authUrl ? (
                <a
                  className="ml-12 text-xs font-medium underline underline-offset-4"
                  href={server.authUrl}
                >
                  Sign in to finish connecting
                </a>
              ) : null}
              {server.error ? (
                <p className="ml-12 text-xs text-destructive">{server.error}</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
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

  useEffect(() => {
    if (trimmed.length < 2) return undefined

    const timer = setTimeout(() => {
      actions
        .searchMcpDirectory(trimmed)
        .then((found) => {
          setSearch({ query: trimmed, results: found })

          return found
        })
        .catch((cause: unknown) => {
          setSearch({ query: trimmed, results: [], error: errorMessage(cause, "Search failed") })
        })
    }, SEARCH_DELAY_MS)

    return () => clearTimeout(timer)
  }, [trimmed, actions])

  const featured = trimmed
    ? FEATURED_MCP_SERVERS.filter((entry) =>
        `${entry.title} ${entry.description}`.toLowerCase().includes(trimmed.toLowerCase()),
      )
    : FEATURED_MCP_SERVERS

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

      {featured.length > 0 ? (
        <EntryGrid
          entries={featured}
          connectedUrls={connectedUrls}
          busyId={busyId}
          onPick={onPick}
        />
      ) : null}

      {trimmed.length >= 2 ? (
        <div className="grid gap-3">
          <div className="flex items-center gap-2">
            <h4 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              MCP Registry
            </h4>
            {searching ? (
              <Loader2 className="size-3 animate-spin text-muted-foreground" aria-hidden="true" />
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">
            Anyone can publish to the registry. Connect only servers whose publisher you trust.
          </p>
          {searchError ? <p className="text-sm text-destructive">{searchError}</p> : null}
          {results?.length === 0 && !searching ? (
            <p className="text-sm text-muted-foreground">No remote servers match “{trimmed}”.</p>
          ) : null}
          {results && results.length > 0 ? (
            <EntryGrid
              entries={results}
              connectedUrls={connectedUrls}
              busyId={busyId}
              onPick={onPick}
            />
          ) : null}
        </div>
      ) : null}
    </section>
  )
}

function EntryGrid({
  entries,
  connectedUrls,
  busyId,
  onPick,
}: {
  entries: readonly McpDirectoryEntry[]
  connectedUrls: Set<string>
  busyId: string | null
  onPick: (entry: McpDirectoryEntry) => Promise<void>
}) {
  return (
    <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
      {entries.map((entry) => {
        const connected = connectedUrls.has(entry.url)

        return (
          <li
            key={`${entry.publisher}:${entry.url}`}
            className="flex flex-col gap-3 rounded-xl border p-4 transition-colors hover:bg-muted/40"
          >
            <div className="flex items-start gap-3">
              <ServerMark title={entry.title} />
              <div className="grid min-w-0 gap-0.5">
                <span className="truncate text-sm font-medium">{entry.title}</span>
                <span className="truncate text-xs text-muted-foreground">{entry.publisher}</span>
              </div>
            </div>
            <p className="line-clamp-2 flex-1 text-xs text-muted-foreground">
              {entry.description || "No description."}
            </p>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-muted-foreground">
                {AUTH_LABEL[entry.auth] ?? "Sign-in"}
              </span>
              <Button
                size="sm"
                variant={connected ? "ghost" : "outline"}
                disabled={connected || busyId === entry.id}
                onClick={() => void onPick(entry)}
              >
                {connected ? "Connected" : null}
                {!connected && busyId === entry.id ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden="true" /> Connecting
                  </>
                ) : null}
                {!connected && busyId !== entry.id ? "Connect" : null}
              </Button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}

/** How a directory server signs in, as its row says it. */
const AUTH_LABEL: Record<string, string> = { none: "No sign-in", token: "Token" }

/** A two-letter tile standing in for a server's logo. */
function ServerMark({ title }: { title: string }) {
  const letters =
    title
      .split(/[\s-]+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase())
      .join("") || "?"

  return (
    <span
      aria-hidden="true"
      className="grid size-9 shrink-0 place-items-center rounded-lg bg-muted text-xs font-semibold text-muted-foreground"
    >
      {letters}
    </span>
  )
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
