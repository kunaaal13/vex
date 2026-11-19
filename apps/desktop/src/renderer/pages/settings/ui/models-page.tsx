import { useQuery } from "@tanstack/react-query"
import { CONNECTIONS, CONNECTION_GROUPS, type Connection } from "@vex/core/engines/connections"
import { errorMessage } from "@vex/core/shared/errors"
import { isUndefined } from "@vex/core/shared/guards"
import type { ApiKeyProvider, ApiKeySummary } from "@vex/core/vault/key-schema"
import { type FormEvent, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useSecretMutation } from "@/shared/hooks/use-secret-mutation"
import { desktopBridge } from "@/shared/lib/desktop"
import { formText } from "@/shared/lib/form-data"
import { useAlert } from "@/shared/ui/alert"
import { EngineLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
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
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/shared/ui/dropdown-menu"
import { ChevronRight, MoreHorizontal, Search } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import {
  SettingsCard,
  SettingsRow,
  SettingsLogo,
  SettingsSection,
  SettingsStatus,
} from "@/shared/ui/settings-panel"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ConnectProviderDialog } from "./connect-provider-dialog"
import { SettingsHeader } from "./settings-layout"

/** A sign-in credential has no meaningful tail to show; an API key shows its last 4 characters. */
function showsTail(row: Connection): boolean {
  return row.kind !== "credential" || row.signIn === null
}

/** `https://api.groq.com/openai/v1` → `api.groq.com`, for the stored endpoint line. */
function hostOf(baseUrl: string): string {
  return new URL(baseUrl).host
}

function matches(needle: string, text: string): boolean {
  return needle.length === 0 || text.toLowerCase().includes(needle)
}

/** One row of what a bot can already run on, from a stored credential, the endpoint, or Workers AI. */
interface Connected {
  id: string
  label: string
  detail: string
  /** The row it can be replaced or removed from; null for one that is always there. */
  connection: Connection | null
  removable: boolean
}

/**
 * Models: the one place a bot's model comes from. What is connected sits at the top; the rest is a
 * directory of plans and providers, each a row that opens the short sheet that connects it.
 */
export function ModelsPage() {
  const { userId, actions } = useHubActions()
  const alert = useAlert()
  const [advanced] = useAdvancedMode()
  const keys = useQuery(hubQueries.apiKeys(userId))
  const custom = useQuery(hubQueries.customProvider(userId))

  const [connecting, setConnecting] = useState<Connection | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [query, setQuery] = useState("")

  const needle = query.trim().toLowerCase()
  const inApp = desktopBridge() !== null

  const removal = useActionMutation({
    mutationFn: actions.removeApiKey,
    successMessage: "Key removed",
    errorMessage: "Could not remove the key",
  })

  const customRemoval = useActionMutation({
    mutationFn: actions.removeCustomProvider,
    successMessage: "Endpoint removed",
    errorMessage: "Could not remove the endpoint",
  })

  const customSave = useSecretMutation({
    mutationFn: actions.setCustomProvider,
    successMessage: "Endpoint saved",
    errorMessage: "Could not save the endpoint",
  })

  /** A plan signs in through the desktop app; the browser build has no sandbox to sign in to. */
  const offered = CONNECTIONS.filter(
    (row) => (inApp || row.group !== "subscription") && (row.advanced !== true || advanced),
  )

  const stored = new Map<ApiKeyProvider, ApiKeySummary>(
    (keys.data ?? []).map((key) => [key.provider, key]),
  )

  const connected: Connected[] = [
    {
      id: "workers-ai",
      label: "Workers AI",
      detail: "Included with Vex. No key needed.",
      connection: null,
      removable: false,
    },
  ]

  for (const row of offered) {
    if (row.kind === "declared") continue

    const key = stored.get(row.provider)

    if (!key) continue

    connected.push({
      id: row.id,
      label: row.label,
      detail: showsTail(row) ? `Key ••••${key.last4}` : `Your ${row.vendor} plan`,
      connection: row,
      removable: true,
    })
  }

  if (custom.data) {
    connected.push({
      id: "custom",
      label: "Your own endpoint",
      detail: `${hostOf(custom.data.baseUrl)} · ••••${custom.data.last4}`,
      connection: null,
      removable: true,
    })
  }

  const available = offered.filter(
    (row) =>
      !isUndefined(keys.data) &&
      row.kind !== "declared" &&
      (row.kind !== "credential" || row.enrollmentPaused !== true) &&
      !stored.has(row.provider),
  )

  const groups = CONNECTION_GROUPS.flatMap((group) => {
    const rows = available.filter(
      (row) =>
        row.group === group.id &&
        matches(needle, `${row.label} ${row.vendor} ${group.title} ${row.hint}`),
    )

    return rows.length > 0 ? [{ group, rows }] : []
  })

  const unavailable = offered.filter(
    (row) =>
      (row.kind === "declared" ||
        (row.kind === "credential" && row.enrollmentPaused && !stored.has(row.provider))) &&
      matches(needle, `${row.label} ${row.vendor} ${row.hint}`),
  )

  const shownConnected = connected.filter((item) => matches(needle, `${item.label} ${item.detail}`))
  const customAvailable =
    custom.data === null && matches(needle, "Your own endpoint Custom OpenAI-compatible HTTPS")
  const nothingFound =
    !isUndefined(keys.data) &&
    !isUndefined(custom.data) &&
    !customAvailable &&
    groups.length === 0 &&
    shownConnected.length === 0 &&
    unavailable.length === 0

  async function onRemove(row: Connection) {
    if (row.kind === "declared") return

    const confirmed = await alert.confirm({
      title: `Remove the ${row.label} connection?`,
      description: "Bots using it stop until you connect it again.",
      destructive: true,
      confirmLabel: "Remove",
    })

    if (confirmed) removal.mutate(row.provider)
  }

  async function onRemoveCustom() {
    const confirmed = await alert.confirm({
      title: "Remove your own endpoint?",
      description: "Bots using it stop until you connect it again.",
      destructive: true,
      confirmLabel: "Remove",
    })

    if (confirmed) customRemoval.mutate(undefined)
  }

  async function onSaveCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)

    try {
      await customSave.submit({
        baseUrl: formText(form, "baseUrl"),
        model: formText(form, "model"),
        key: formText(form, "key"),
      })
      setCustomOpen(false)
    } catch {
      // The mutation reports the failure and leaves the sheet open for retry.
    }
  }

  return (
    <>
      <SettingsHeader title="Models" description="Sign in to a plan, or add a provider key." />

      {keys.error ? (
        <div className="mb-4 flex items-center gap-3">
          <p role="alert" className="text-md text-destructive">
            {errorMessage(keys.error, "Could not load your connections.")}
          </p>
          <Button variant="outline" size="sm" onClick={() => void keys.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}
      {custom.error ? (
        <div className="mb-4 flex items-center gap-3">
          <p role="alert" className="text-md text-destructive">
            {errorMessage(custom.error, "Could not load your own endpoint.")}
          </p>
          <Button variant="outline" size="sm" onClick={() => void custom.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}
      {keys.isPending || custom.isPending ? (
        <output className="mb-4 block text-md text-muted-foreground">Loading connections…</output>
      ) : null}

      <div className="relative mb-6 w-full">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          aria-label="Search plans and providers"
          placeholder="Search plans and providers"
          className="pl-8"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>

      {needle.length === 0 || shownConnected.length > 0 ? (
        <SettingsSection title="Connected">
          <SettingsCard>
            {shownConnected.map((item) => (
              <div key={item.id} className="flex min-h-14 items-center gap-3 p-4">
                <SettingsLogo>
                  <EngineLogo engine={item.id} />
                </SettingsLogo>
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-md font-medium text-foreground">{item.label}</span>
                  <span className="truncate text-md text-muted-foreground">{item.detail}</span>
                </span>
                {item.removable ? (
                  <ConnectedMenu
                    busy={removal.isPending || customRemoval.isPending}
                    onReplace={
                      item.connection?.kind === "credential" && item.connection.enrollmentPaused
                        ? null
                        : () =>
                            item.connection ? setConnecting(item.connection) : setCustomOpen(true)
                    }
                    onRemove={() =>
                      item.connection ? void onRemove(item.connection) : void onRemoveCustom()
                    }
                  />
                ) : null}
              </div>
            ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}

      {groups.map(({ group, rows }) => (
        <SettingsSection key={group.id} title={group.title} description={group.description}>
          <SettingsCard>
            {rows.map((row) => (
              <AvailableRow
                key={row.id}
                id={row.id}
                label={row.label}
                onOpen={() => setConnecting(row)}
              />
            ))}
          </SettingsCard>
        </SettingsSection>
      ))}

      {customAvailable ? (
        <SettingsSection
          title="Your own endpoint"
          description={CONNECTION_GROUPS.find((group) => group.id === "custom")?.description}
        >
          <SettingsCard>
            <AvailableRow id="custom" label="Custom endpoint" onOpen={() => setCustomOpen(true)} />
          </SettingsCard>
        </SettingsSection>
      ) : null}

      {unavailable.length > 0 ? (
        <SettingsSection
          title="Not available yet"
          description="Providers Vex cannot connect to today, and why."
        >
          <SettingsCard>
            {unavailable.map((row) => (
              <SettingsRow
                key={row.id}
                logo={<EngineLogo engine={row.id} />}
                title={row.label}
                description={row.hint}
                status={<SettingsStatus>Not available</SettingsStatus>}
              />
            ))}
          </SettingsCard>
        </SettingsSection>
      ) : null}

      {nothingFound ? (
        <p className="mt-6 px-1 text-md text-muted-foreground">
          No plan or provider matches “{query.trim()}”.
        </p>
      ) : null}

      <ConnectProviderDialog
        connection={connecting}
        replacing={
          connecting !== null && connecting.kind !== "declared" && stored.has(connecting.provider)
        }
        onClose={() => setConnecting(null)}
      />

      <Dialog
        open={customOpen}
        onOpenChange={(open) => {
          if (!open && !customSave.isPending) setCustomOpen(false)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Your own endpoint</DialogTitle>
            <DialogDescription id="custom-hint">
              An OpenAI-compatible API at a public HTTPS address. The key is sent only there.
            </DialogDescription>
          </DialogHeader>
          <form className="grid gap-4" onSubmit={(event) => void onSaveCustom(event)}>
            <div className="grid gap-2">
              <Label htmlFor="custom-base-url">Base URL</Label>
              <Input
                id="custom-base-url"
                name="baseUrl"
                autoComplete="off"
                placeholder="https://api.example.com/v1"
                defaultValue={custom.data?.baseUrl}
                required
                readOnly={customSave.isPending}
                aria-describedby="custom-hint"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="custom-model">Model id</Label>
              <Input
                id="custom-model"
                name="model"
                autoComplete="off"
                placeholder="the model's id at that endpoint"
                defaultValue={custom.data?.model}
                required
                readOnly={customSave.isPending}
                aria-describedby="custom-hint"
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="custom-key">API key</Label>
              <Input
                id="custom-key"
                name="key"
                type="password"
                autoComplete="off"
                placeholder="API key"
                minLength={8}
                required
                readOnly={customSave.isPending}
                aria-describedby="custom-hint"
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={customSave.isPending}>
                {customSave.isPending ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** A connected provider's menu: connect it again, or remove it. */
function ConnectedMenu({
  busy,
  onReplace,
  onRemove,
}: {
  busy: boolean
  onReplace: (() => void) | null
  onRemove: () => void
}) {
  return (
    <DropdownMenu>
      <IconTooltip label="Connection actions">
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="text-muted-foreground"
              aria-label="Connection actions"
              disabled={busy}
            />
          }
        >
          <MoreHorizontal aria-hidden="true" />
        </DropdownMenuTrigger>
      </IconTooltip>
      <DropdownMenuContent align="end" className="w-40">
        {onReplace ? (
          <>
            <DropdownMenuItem onClick={onReplace}>Replace…</DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** One provider you can add: the whole row is the control that opens its sheet. */
function AvailableRow({ id, label, onOpen }: { id: string; label: string; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-12 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-hover focus-visible:focus-ring-inset"
    >
      <SettingsLogo>
        <EngineLogo engine={id} />
      </SettingsLogo>
      <span className="min-w-0 flex-1 truncate text-md font-medium text-foreground">{label}</span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}
