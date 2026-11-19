import { pluginSections } from "@vex/core/plugins/catalog"
import type { PluginRow } from "@vex/core/plugins/schema"
import { useState } from "react"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { desktopBridge } from "@/shared/lib/desktop"
import { Button } from "@/shared/ui/button"
import { Search } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"

/** How each row state reads beside its name. A connectable row says it all in its hint. */
const STATE_LABEL = {
  connected: "Connected",
  ready: "Needs no account",
  connectable: null,
  "sign-in-started": "Waiting for sign-in",
  unavailable: "Unavailable",
} satisfies Record<PluginRow["state"], string | null>

/** The app's logo, or its first letter when Composio publishes none. */
function PluginLogo({ row }: { row: PluginRow }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null)
  const logo = row.logo

  if (logo && logo !== failedUrl && desktopBridge()) {
    return (
      <img
        src={logo}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailedUrl(logo)}
      />
    )
  }

  return (
    <span aria-hidden="true" className="text-xs font-medium text-muted-foreground">
      {row.label.slice(0, 1).toUpperCase()}
    </span>
  )
}

/** Composio's apps as plugin rows: connect, wait for the link, or read why it cannot connect. */
export function PluginList({
  rows,
  found,
  query,
  searching,
  searchFailed,
  onQueryChange,
  onConnect,
}: {
  /** The apps this read returned: the first pageful of Composio's catalog. */
  rows: PluginRow[]
  /** What Composio matched to `query`, which is where apps past that page are found. */
  found: PluginRow[] | undefined
  query: string
  searching: boolean
  searchFailed: boolean
  onQueryChange: (query: string) => void
  onConnect: (toolkit: string) => Promise<{ redirectUrl: string }>
}) {
  const request = useActionMutation({
    mutationFn: async (toolkit: string) => {
      const answer = await onConnect(toolkit)

      // The hosted page finishes the connection and returns to this screen.
      window.location.assign(answer.redirectUrl)
    },
    loadingMessage: "Opening sign-in…",
    errorMessage: "Could not start the sign-in",
  })

  if (rows.length === 0) return null

  const needle = query.trim().toLowerCase()
  const matching = needle
    ? (found ?? rows.filter((row) => row.label.toLowerCase().includes(needle)))
    : rows
  const sections = pluginSections(matching)

  return (
    <>
      <div className="relative mb-4 w-full">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          aria-label="Search plugins"
          placeholder="Search plugins"
          className="pl-8"
          value={query}
          maxLength={64}
          onChange={(event) => onQueryChange(event.target.value)}
        />
      </div>
      {searchFailed ? (
        <p role="alert" className="px-1 text-xs text-destructive">
          Could not search plugins. Change your search to try again.
        </p>
      ) : null}
      {sections.length === 0 && !searchFailed ? (
        <p className="px-1 text-xs text-muted-foreground">
          {searching ? `Searching all of Composio for “${query.trim()}”…` : null}
          {!searching ? `No plugin matches “${query.trim()}”.` : null}
        </p>
      ) : null}
      {sections.map(({ group, rows: sectionRows }) => (
        <SettingsSection key={group.id} title={group.title} description={group.description}>
          <SettingsCard>
            {sectionRows.map((row) => (
              <SettingsRow
                key={row.id}
                leading={<PluginLogo row={row} />}
                title={row.label}
                description={row.hint}
                status={STATE_LABEL[row.state]}
                control={
                  row.state === "connectable" ? (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={request.isPending}
                      onClick={() => request.mutate(row.id)}
                    >
                      Connect
                    </Button>
                  ) : null
                }
              />
            ))}
          </SettingsCard>
        </SettingsSection>
      ))}
    </>
  )
}
