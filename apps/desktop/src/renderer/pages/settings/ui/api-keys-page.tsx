import { useQuery } from "@tanstack/react-query"
import { PRESETS, presetFor } from "@vex/core/engines/presets"
import { errorMessage } from "@vex/core/shared/errors"
import { ApiKeyProvider, type PresetProvider } from "@vex/core/vault/key-schema"
import { type FormEvent, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAdvancedMode } from "@/shared/hooks/use-advanced-mode"
import { useSecretMutation } from "@/shared/hooks/use-secret-mutation"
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
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { SettingsCard, SettingsRow } from "@/shared/ui/settings-panel"

import { SettingsHeader } from "./settings-layout"

/** What the page shows for one key provider. */
interface ProviderInfo {
  label: string
  hint: string
  logo: string
  /** What a pasted key looks like, as the key field's placeholder. */
  placeholder: string
}

/** `https://api.groq.com/openai/v1` → `api.groq.com`: where that provider's key is sent. */
function hostOf(baseUrl: string): string {
  return new URL(baseUrl).host
}

/**
 * Every provider with a pinned URL, from the catalog's presets, so a new provider needs no edit
 * here. The hint names the host the key goes to, which is the page's whole promise.
 */
const PRESET_ROWS = Object.fromEntries(
  PRESETS.map((preset) => [
    preset.id,
    {
      label: preset.label,
      hint: preset.local
        ? `Runs on ${hostOf(preset.baseUrl)} with no key`
        : `Keys go to ${hostOf(preset.baseUrl)}`,
      logo: preset.id,
      placeholder: "API key",
    },
  ]),
) as Record<PresetProvider, ProviderInfo>

/** Providers whose credential is not a preset: two CLI logins and TypeSafe. */
const OTHER_ROWS = {
  typesafe: {
    label: "TypeSafe",
    hint: "Optional · avatar picks work without it",
    logo: "typesafe",
    placeholder: "API key",
  },
  "claude-auth": {
    label: "Claude login",
    logo: "claude-code",
    hint: "Use Models & Plans to sign in, or paste a token from `claude setup-token`.",
    placeholder: "sk-ant-oat01-…",
  },
  "codex-auth": {
    label: "Codex login",
    logo: "codex",
    hint: "Use Models & Plans to sign in, or paste ~/.codex/auth.json from your own machine.",
    placeholder: '{ "tokens": … }',
  },
} satisfies Record<Exclude<ApiKeyProvider, PresetProvider>, ProviderInfo>

const PROVIDERS: Record<ApiKeyProvider, ProviderInfo> = { ...PRESET_ROWS, ...OTHER_ROWS }

/** The rows this page offers: every provider that takes a key, so a loopback server is left out. */
const KEY_ROWS = ApiKeyProvider.options.filter((id) => !presetFor(id)?.local)

/** Login files (a pasted auth.json) have no meaningful tail; keys show their last 4 characters. */
const LOGIN_PROVIDERS = new Set<ApiKeyProvider>(["codex-auth", "claude-auth"])

/** The key field's label for providers whose credential is not called a key. */
const KEY_LABEL: Partial<Record<ApiKeyProvider, string>> = {
  "codex-auth": "auth.json",
  "claude-auth": "Token",
}

/** Bring-your-own API keys. Keys are sealed in the hub; only the last 4 characters come back. */
export function ApiKeysPage() {
  const { userId, actions } = useHubActions()
  const alert = useAlert()
  const [advanced] = useAdvancedMode()
  const keys = useQuery(hubQueries.apiKeys(userId))
  const custom = useQuery(hubQueries.customProvider(userId))
  const [editing, setEditing] = useState<ApiKeyProvider | null>(null)
  const [customOpen, setCustomOpen] = useState(false)
  const [keyError, setKeyError] = useState<string | null>(null)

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

  function openEditor(id: ApiKeyProvider) {
    setKeyError(null)
    setEditing(id)
  }

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!editing) return

    const key = formText(new FormData(event.currentTarget), "key")

    try {
      await save.submit({ provider: editing, key })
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

  async function onRemove(id: ApiKeyProvider) {
    const remove = await alert.confirm({
      title: `Remove the ${PROVIDERS[id].label} key?`,
      description: "Bots on this engine stop working until you add it again.",
      destructive: true,
      confirmLabel: "Remove key",
    })

    if (!remove) return

    deletion.mutate(id)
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

  return (
    <>
      <SettingsHeader
        title="API keys"
        description="Optional: add a provider's key to use its models; bots run on Workers AI without one."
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
      <SettingsCard>
        {KEY_ROWS.map((id) => {
          if (id === "typesafe" && !advanced) return null

          const stored = keys.data?.find((key) => key.provider === id)

          return (
            <SettingsRow
              key={id}
              leading={<EngineLogo engine={PROVIDERS[id].logo} />}
              title={PROVIDERS[id].label}
              description={
                id === "typesafe"
                  ? "Optional fallback when no shared TypeSafe key is configured."
                  : PROVIDERS[id].hint
              }
              status={
                keys.isPending ? (
                  "Loading…"
                ) : keys.error ? (
                  "Unavailable"
                ) : stored ? (
                  <StoredStatus id={id} last4={stored.last4} addedAt={stored.addedAt} />
                ) : (
                  "Not set"
                )
              }
              control={
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={keys.isPending || Boolean(keys.error) || save.isPending}
                    onClick={() => openEditor(id)}
                  >
                    {stored ? "Replace" : "Add"}
                  </Button>
                  {stored ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-destructive"
                      disabled={deletion.isPending}
                      onClick={() => void onRemove(id)}
                    >
                      Remove
                    </Button>
                  ) : null}
                </>
              }
            />
          )
        })}
        <SettingsRow
          leading={<EngineLogo engine="custom" />}
          title="Custom endpoint"
          description="Your own base URL, key and model. The key is sent to that URL and nowhere else."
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

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open && !save.isPending) setEditing(null)
        }}
      >
        {editing ? (
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{PROVIDERS[editing].label}</DialogTitle>
              <DialogDescription id="api-key-hint">{PROVIDERS[editing].hint}</DialogDescription>
            </DialogHeader>
            <form className="grid gap-4" onSubmit={(event) => void onSave(event)}>
              <div className="grid gap-2">
                <Label htmlFor="api-key">{KEY_LABEL[editing] ?? "API key"}</Label>
                <Input
                  id="api-key"
                  name="key"
                  type="password"
                  autoComplete="off"
                  placeholder={PROVIDERS[editing].placeholder}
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
              An https base URL, a model id and a key. The key is sent to this URL only, and never
              to an address on your own network.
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

/** A saved key's status line: Saved, its last 4 characters (keys only) and when it was added. */
function StoredStatus({
  id,
  last4,
  addedAt,
}: {
  id: ApiKeyProvider
  last4: string
  addedAt: number
}) {
  const tail = LOGIN_PROVIDERS.has(id) ? "" : ` · ••••${last4}`

  return (
    <span className="tabular-nums">
      Saved{tail} · added {new Date(addedAt).toLocaleDateString()}
    </span>
  )
}
