import { useQuery } from "@tanstack/react-query"
import { CONNECTIONS, CONNECTION_GROUPS, type Connection } from "@vex/core/engines/connections"
import { isUndefined } from "@vex/core/utils/guards"
import type { ApiKeyProvider, ApiKeySummary } from "@vex/core/vault/key-schema"
import { type FormEvent, useRef, useState } from "react"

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
import {
  ChevronDown,
  ChevronRight,
  MoreHorizontal,
  RefreshCw,
  Search,
  Trash2,
} from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { PageHeader } from "@/shared/ui/page-header"
import {
  SettingsCard,
  SettingsRow,
  SettingsLogo,
  SettingsSection,
} from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"
import { IconTooltip } from "@/shared/ui/tooltip"

import { ConnectProviderDialog } from "./connect-provider-dialog"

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
  const searchInput = useRef<HTMLInputElement>(null)
  const addProvider = useRef<HTMLElement>(null)
  const returnTarget = useRef<HTMLElement | null>(null)

  const needle = query.trim().toLowerCase()
  const inApp = desktopBridge() !== null

  const removal = useActionMutation({
    mutationFn: actions.removeApiKey,
    successMessage: "Key removed",
    errorMessage: "Could not remove the key",
    onSuccess: () => addProvider.current?.focus(),
  })

  const customRemoval = useActionMutation({
    mutationFn: actions.removeCustomProvider,
    successMessage: "Endpoint removed",
    errorMessage: "Could not remove the endpoint",
    onSuccess: () => addProvider.current?.focus(),
  })

  const customSave = useSecretMutation({
    mutationFn: actions.setCustomProvider,
    successMessage: "Endpoint saved",
    errorMessage: "Could not save the endpoint",
  })

  const supported = CONNECTIONS.filter((row) => inApp || row.group !== "subscription")
  const offered = supported.filter((row) => row.advanced !== true || advanced)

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

  for (const row of supported) {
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
      needle.length > 0 &&
      (row.kind === "declared" ||
        (row.kind === "credential" && row.enrollmentPaused && !stored.has(row.provider))) &&
      matches(needle, `${row.label} ${row.vendor} ${row.hint}`),
  )

  const customAvailable =
    custom.data === null &&
    matches(needle, "Custom endpoint Your own endpoint OpenAI-compatible HTTPS")
  const nothingFound =
    needle.length > 0 &&
    !isUndefined(keys.data) &&
    !isUndefined(custom.data) &&
    !customAvailable &&
    groups.length === 0 &&
    unavailable.length === 0

  function openProvider(row: Connection | null, trigger: HTMLButtonElement | null = null) {
    returnTarget.current = trigger

    if (row) setConnecting(row)
    else setCustomOpen(true)
  }

  function returnFocus(): HTMLElement | true {
    const target = returnTarget.current

    return target?.isConnected ? target : true
  }

  function closeProvider(outcome: "saved" | "cancelled") {
    if (outcome === "saved" && returnTarget.current) returnTarget.current = searchInput.current

    setConnecting(null)
  }

  async function onRemove(row: Connection) {
    if (row.kind === "declared") return

    const confirmed = await alert.confirm({
      title: `Remove the ${row.label} connection?`,
      description: "Bots using it stop until you connect it again.",
      destructive: true,
      confirmLabel: "Remove connection",
    })

    if (confirmed) removal.mutate(row.provider)
  }

  async function onRemoveCustom() {
    const confirmed = await alert.confirm({
      title: "Remove your own endpoint?",
      description: "Bots using it stop until you connect it again.",
      destructive: true,
      confirmLabel: "Remove endpoint",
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

      if (returnTarget.current) returnTarget.current = searchInput.current

      setCustomOpen(false)
    } catch {
      // The mutation reports the failure and leaves the sheet open for retry.
    }
  }

  return (
    <>
      <PageHeader title="Models" />

      {keys.isError ? (
        <ErrorState
          className="pt-0"
          message="Couldn't load your connections."
          onRetry={() => void keys.refetch()}
          retrying={keys.isFetching}
        />
      ) : null}
      {custom.isError ? (
        <ErrorState
          className="pt-0"
          message="Couldn't load your own endpoint."
          onRetry={() => void custom.refetch()}
          retrying={custom.isFetching}
        />
      ) : null}
      {keys.isPending || custom.isPending ? (
        <LoadingState className="pt-0">Loading connections…</LoadingState>
      ) : null}

      <SettingsSection title="Connected">
        <SettingsCard>
          {connected.map((item) => (
            <SettingsRow
              key={item.id}
              density="compact"
              logo={<EngineLogo engine={item.id} />}
              title={item.label}
              description={<span className="wrap-anywhere">{item.detail}</span>}
              control={
                item.removable ? (
                  <ConnectedMenu
                    label={item.label}
                    busy={removal.isPending || customRemoval.isPending}
                    onReplace={
                      item.connection?.kind === "credential" && item.connection.enrollmentPaused
                        ? null
                        : () => openProvider(item.connection)
                    }
                    onRemove={() =>
                      item.connection ? void onRemove(item.connection) : void onRemoveCustom()
                    }
                  />
                ) : null
              }
            />
          ))}
        </SettingsCard>
      </SettingsSection>

      <details className="group mt-6">
        <summary
          ref={addProvider}
          className="-mx-2 flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-md px-2 text-sm font-medium text-foreground outline-none hover:bg-hover focus-visible:focus-ring [&::-webkit-details-marker]:hidden"
        >
          Add provider
          <ChevronDown
            aria-hidden="true"
            className="size-4 text-muted-foreground group-open:rotate-180"
          />
        </summary>
        <div className="relative mt-3 mb-5">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={searchInput}
            type="search"
            aria-label="Search providers"
            placeholder="Search providers"
            className="pl-8"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
          />
        </div>

        {customAvailable ? (
          <SettingsCard>
            <AvailableRow
              id="custom"
              label="Custom endpoint"
              onOpen={(trigger) => openProvider(null, trigger)}
            />
          </SettingsCard>
        ) : null}

        {groups.map(({ group, rows }) => (
          <SettingsSection key={group.id} title={group.title} description={group.description}>
            <SettingsCard>
              {rows.map((row) => (
                <AvailableRow
                  key={row.id}
                  id={row.id}
                  label={row.label}
                  onOpen={(trigger) => openProvider(row, trigger)}
                />
              ))}
            </SettingsCard>
          </SettingsSection>
        ))}

        {unavailable.length > 0 ? (
          <SettingsSection title="Unavailable providers">
            <SettingsCard>
              {unavailable.map((row) => (
                <SettingsRow
                  key={row.id}
                  logo={<EngineLogo engine={row.id} />}
                  title={row.label}
                  description={row.hint}
                />
              ))}
            </SettingsCard>
          </SettingsSection>
        ) : null}

        {nothingFound ? (
          <EmptyState
            title="No matching providers to add."
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQuery("")
                  searchInput.current?.focus()
                }}
              >
                Clear search
              </Button>
            }
          />
        ) : null}
      </details>

      <ConnectProviderDialog
        connection={connecting}
        replacing={
          connecting !== null && connecting.kind !== "declared" && stored.has(connecting.provider)
        }
        onClose={closeProvider}
        finalFocus={returnFocus}
      />

      <Dialog
        open={customOpen}
        onOpenChange={(open) => {
          if (!open && !customSave.isPending) setCustomOpen(false)
        }}
      >
        <DialogContent finalFocus={returnFocus}>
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
                type="url"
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
  label,
  busy,
  onReplace,
  onRemove,
}: {
  /** The connection's name, for the trigger's accessible name. */
  label: string
  busy: boolean
  onReplace: (() => void) | null
  onRemove: () => void
}) {
  return (
    <DropdownMenu>
      <IconTooltip label={`More for ${label}`}>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              className="rounded-md text-muted-foreground"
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
            <DropdownMenuItem onClick={onReplace}>
              <RefreshCw aria-hidden="true" />
              Replace…
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuItem variant="destructive" onClick={onRemove}>
          <Trash2 aria-hidden="true" />
          Remove…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** One provider you can add: the whole row is the control that opens its sheet. */
function AvailableRow({
  id,
  label,
  onOpen,
}: {
  id: string
  label: string
  onOpen: (trigger: HTMLButtonElement) => void
}) {
  return (
    <button
      type="button"
      onClick={(event) => onOpen(event.currentTarget)}
      className="flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-start transition-colors outline-none hover:bg-hover focus-visible:focus-ring-inset"
    >
      <SettingsLogo>
        <EngineLogo engine={id} />
      </SettingsLogo>
      <span className="min-w-0 flex-1 text-md font-medium wrap-anywhere text-foreground">
        {label}
      </span>
      <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}
