import { useQuery } from "@tanstack/react-query"
import { CONNECTIONS, CONNECTION_GROUPS, type Connection } from "@vex/core/engines/connections"
import { errorMessage } from "@vex/core/shared/errors"
import type { ApiKeyProvider } from "@vex/core/vault/key-schema"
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
import { Search } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"

import { SettingsHeader } from "./settings-layout"

/** What the page searches for the custom endpoint, which is a form rather than a provider. */
const CUSTOM_SEARCH = "custom endpoint base url key model"

/** The last section's line, from the same catalog the other sections read. */
const CUSTOM_DESCRIPTION = CONNECTION_GROUPS.find((group) => group.id === "custom")?.description

/** A sign-in credential has no meaningful tail to show; an API key shows its last 4 characters. */
function showsTail(row: Connection): boolean {
  return row.kind !== "credential" || row.signIn === null
}

/** The key field's label and placeholder where a credential is not called an API key. */
interface CredentialField {
  label: string
  placeholder: string
}

const CREDENTIAL_FIELDS = new Map<ApiKeyProvider, CredentialField>([
  ["cloudflare-gateway", { label: "Cloudflare API token", placeholder: "Workers AI Read token" }],
  ["codex-auth", { label: "auth.json", placeholder: '{ "tokens": … }' }],
  ["claude-auth", { label: "Token", placeholder: "sk-ant-oat01-…" }],
])

/** `https://api.groq.com/openai/v1` → `api.groq.com`, for the stored endpoint line. */
function hostOf(baseUrl: string): string {
  return new URL(baseUrl).host
}

function matches(needle: string, text: string): boolean {
  return needle.length === 0 || text.toLowerCase().includes(needle)
}

/** Provider rows and the user's own endpoint, grouped by how each one is bought. */
export function ApiKeysPage() {
  const { userId, actions } = useHubActions()
  const alert = useAlert()
  const [advanced] = useAdvancedMode()
  const keys = useQuery(hubQueries.apiKeys(userId))
  const custom = useQuery(hubQueries.customProvider(userId))
  const [editing, setEditing] = useState<Connection | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)
  const [query, setQuery] = useState("")

  const needle = query.trim().toLowerCase()
  const inApp = desktopBridge() !== null

  const deletion = useActionMutation({
    mutationFn: actions.removeApiKey,
    loadingMessage: "Removing key…",
    successMessage: "Key removed",
    errorMessage: "Could not remove key",
  })

  const customRemoval = useActionMutation({
    mutationFn: actions.removeCustomProvider,
    loadingMessage: "Removing endpoint…",
    successMessage: "Endpoint removed",
    errorMessage: "Could not remove endpoint",
  })

  // The key travels in the submitted values, never as a retained mutation variable.
  const save = useSecretMutation({
    mutationFn: actions.setApiKey,
    successMessage: "Key saved",
    errorMessage: "Could not save key",
  })

  const saveCustom = useSecretMutation({
    mutationFn: actions.setCustomProvider,
    successMessage: "Endpoint saved",
    errorMessage: "Could not save endpoint",
  })

  function openEditor(row: Connection) {
    setKeyError(null)
    setEditing(row)
  }

  function closeEditor() {
    if (!save.isPending) setEditing(null)
  }

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!editing || editing.kind === "declared") return

    const form = new FormData(event.currentTarget)
    const key = formText(form, "key")
    const { provider } = editing

    try {
      if (provider === "cloudflare-gateway") {
        await save.submit({
          provider,
          key,
          accountId: formText(form, "accountId"),
          gatewayId: formText(form, "gatewayId"),
          model: formText(form, "model"),
        })
      } else {
        await save.submit({ provider, key })
      }

      setEditing(null)
    } catch {
      // The mutation reports the failure and leaves the dialog open for retry.
    }
  }

  async function onSaveCustom(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const form = new FormData(event.currentTarget)

    try {
      await saveCustom.submit({
        baseUrl: formText(form, "baseUrl"),
        model: formText(form, "model"),
        key: formText(form, "key"),
      })
      setCustomOpen(false)
    } catch {
      // The mutation reports the failure and leaves the dialog open for retry.
    }
  }

  async function onRemove(provider: ApiKeyProvider, label: string) {
    const remove = await alert.confirm({
      title: `Remove the ${label} key?`,
      description: "Bots on this engine stop working until you add it again.",
      destructive: true,
      confirmLabel: "Remove key",
    })

    if (!remove) return

    deletion.mutate(provider)
  }

  async function onRemoveCustom() {
    const remove = await alert.confirm({
      title: "Remove the custom endpoint?",
      description: "Bots on it stop working until you add it again.",
      destructive: true,
      confirmLabel: "Remove endpoint",
    })

    if (!remove) return

    customRemoval.mutate(undefined)
  }

  // A declared row has nothing to add, so it is skipped before its provider is ever read.
  const sections = CONNECTION_GROUPS.flatMap((group) => {
    if (group.id === "custom" || (!inApp && group.id === "subscription")) return []

    const rows = CONNECTIONS.filter(
      (row) =>
        row.group === group.id &&
        (row.advanced !== true || advanced) &&
        // The section's own title is searchable too, so finding a group by name works.
        matches(needle, `${row.label} ${row.vendor} ${group.title} ${row.hint}`),
    )

    return rows.length > 0 ? [{ group, rows }] : []
  })

  const showCustom = matches(needle, CUSTOM_SEARCH)

  return (
    <>
      <SettingsHeader
        title="Connections"
        description="Add a key for your model provider. Bots can also use Workers AI."
      />
      {keys.error ? (
        <div className="mb-4 flex items-center gap-3">
          <p role="alert" className="text-md text-destructive">
            {errorMessage(keys.error, "Could not load API key status.")}
          </p>
          <Button variant="outline" size="sm" onClick={() => void keys.refetch()}>
            Retry
          </Button>
        </div>
      ) : null}
      <div className="relative mb-6 w-full">
        <Search
          className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
          aria-hidden="true"
        />
        <Input
          type="search"
          aria-label="Search providers"
          placeholder="Search providers"
          className="pl-8"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      {sections.length === 0 && !showCustom ? (
        <p className="px-1 text-xs text-muted-foreground">No provider matches “{query.trim()}”.</p>
      ) : null}
      {sections.map(({ group, rows }) => (
        <SettingsSection key={group.id} title={group.title} description={group.description}>
          <SettingsCard>
            {rows.map((row) => (
              <ProviderRow
                key={row.id}
                row={row}
                stored={keys.data?.find(
                  (key) => row.kind !== "declared" && key.provider === row.provider,
                )}
                loading={keys.isPending}
                failed={Boolean(keys.error)}
                busy={save.isPending || deletion.isPending}
                onAdd={() => openEditor(row)}
                onRemove={(provider) => void onRemove(provider, row.label)}
              />
            ))}
          </SettingsCard>
        </SettingsSection>
      ))}
      {showCustom ? (
        <SettingsSection title="Custom" description={CUSTOM_DESCRIPTION}>
          <SettingsCard>
            <SettingsRow
              leading={<EngineLogo engine="custom" />}
              title="Custom endpoint"
              description="The key is sent only to the endpoint you enter."
              status={
                custom.isPending ? (
                  "Loading…"
                ) : custom.data ? (
                  <span className="tabular-nums">
                    {hostOf(custom.data.baseUrl)} · ••••{custom.data.last4}
                  </span>
                ) : (
                  "Not set"
                )
              }
              control={
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={custom.isPending || saveCustom.isPending}
                    onClick={() => setCustomOpen(true)}
                  >
                    {custom.data ? "Replace" : "Add"}
                  </Button>
                  {custom.data ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-destructive"
                      disabled={customRemoval.isPending}
                      onClick={() => void onRemoveCustom()}
                    >
                      Remove
                    </Button>
                  ) : null}
                </>
              }
            />
          </SettingsCard>
        </SettingsSection>
      ) : null}

      <Dialog open={editing !== null} onOpenChange={(open) => !open && closeEditor()}>
        {editing && editing.kind !== "declared" ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{editing.label}</DialogTitle>
              <DialogDescription id="api-key-hint">{editing.hint}</DialogDescription>
            </DialogHeader>
            <form className="grid gap-4" onSubmit={(event) => void onSave(event)}>
              {editing.provider === "cloudflare-gateway" ? (
                <>
                  <div className="grid gap-2">
                    <Label htmlFor="gateway-account">Account ID</Label>
                    <Input
                      id="gateway-account"
                      name="accountId"
                      required
                      readOnly={save.isPending}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="gateway-id">Gateway ID</Label>
                    <Input id="gateway-id" name="gatewayId" required readOnly={save.isPending} />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="gateway-model">Model id</Label>
                    <Input
                      id="gateway-model"
                      name="model"
                      placeholder="openai/gpt-4.1-mini"
                      required
                      readOnly={save.isPending}
                    />
                  </div>
                </>
              ) : null}
              <div className="grid gap-2">
                <Label htmlFor="api-key">
                  {CREDENTIAL_FIELDS.get(editing.provider)?.label ?? "API key"}
                </Label>
                <Input
                  id="api-key"
                  name="key"
                  type="password"
                  autoComplete="off"
                  placeholder={CREDENTIAL_FIELDS.get(editing.provider)?.placeholder ?? "API key"}
                  minLength={8}
                  required
                  readOnly={save.isPending}
                  aria-describedby={keyError ? "api-key-hint api-key-error" : "api-key-hint"}
                  aria-invalid={keyError ? true : undefined}
                  onChange={() => setKeyError(null)}
                  onBlur={(event) =>
                    setKeyError(
                      event.currentTarget.value.length > 0 && event.currentTarget.value.length < 8
                        ? "Enter at least 8 characters."
                        : null,
                    )
                  }
                />
                {keyError ? (
                  <p id="api-key-error" role="alert" className="text-xs text-destructive">
                    {keyError}
                  </p>
                ) : null}
              </div>
              <DialogFooter>
                <Button type="submit" disabled={save.isPending}>
                  {save.isPending ? "Saving…" : "Save"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        ) : null}
      </Dialog>

      <Dialog
        open={customOpen}
        onOpenChange={(open) => {
          if (!open && !saveCustom.isPending) setCustomOpen(false)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Custom endpoint</DialogTitle>
            <DialogDescription id="custom-hint">
              Enter a public HTTPS base URL for an OpenAI-compatible API.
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
                readOnly={saveCustom.isPending}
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
                readOnly={saveCustom.isPending}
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
                readOnly={saveCustom.isPending}
                aria-describedby="custom-hint"
              />
            </div>
            <DialogFooter>
              <Button type="submit" disabled={saveCustom.isPending}>
                {saveCustom.isPending ? "Saving…" : "Save"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

/** One provider: the key path, the sign-in path, or an honest statement that neither exists. */
function ProviderRow({
  row,
  stored,
  loading,
  failed,
  busy,
  onAdd,
  onRemove,
}: {
  row: Connection
  stored: { last4: string; addedAt: number } | undefined
  loading: boolean
  failed: boolean
  busy: boolean
  onAdd: () => void
  onRemove: (provider: ApiKeyProvider) => void
}) {
  const saved = stored !== undefined

  return (
    <SettingsRow
      leading={<EngineLogo engine={row.id} />}
      title={row.label}
      description={row.hint}
      status={
        row.kind === "declared" ? (
          "Cannot connect yet"
        ) : loading ? (
          "Loading…"
        ) : failed ? (
          "Unavailable"
        ) : stored ? (
          <StoredStatus last4={stored.last4} addedAt={stored.addedAt} showsTail={showsTail(row)} />
        ) : (
          "Not set"
        )
      }
      control={
        row.kind === "declared" ? null : (
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={loading || failed || busy}
              onClick={onAdd}
            >
              {saved ? "Replace" : "Add"}
            </Button>
            {saved ? (
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-destructive"
                disabled={busy}
                onClick={() => onRemove(row.provider)}
              >
                Remove
              </Button>
            ) : null}
          </>
        )
      }
    />
  )
}

/** A saved key's status line: Saved, its last 4 characters (keys only) and when it was added. */
function StoredStatus({
  last4,
  addedAt,
  showsTail,
}: {
  last4: string
  addedAt: number
  showsTail: boolean
}) {
  return (
    <span className="tabular-nums">
      Saved{showsTail ? ` · ••••${last4}` : ""} · added {new Date(addedAt).toLocaleDateString()}
    </span>
  )
}
