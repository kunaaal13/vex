import { useSelector } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { ApiKeyProvider } from "@vex/protocol/hub-socket"
import { errorMessage } from "@vex/shared/errors"
import { z } from "zod"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useSecretMutation } from "@/shared/hooks/use-secret-mutation"
import { useAlert } from "@/shared/ui/alert"
import { EngineLogo } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { Label } from "@/shared/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"

import { SettingsHeader } from "./settings-layout"

/** What the page shows for one key provider. */
interface ProviderInfo {
  label: string
  hint: string
  logo: string
  /** What a pasted key looks like, as the key field's placeholder. */
  placeholder: string
}

/** Each provider's name, where to get its key, and the engine whose logo it wears. */
const PROVIDERS = {
  anthropic: {
    label: "Anthropic",
    hint: "console.anthropic.com → API keys",
    logo: "anthropic",
    placeholder: "sk-ant-…",
  },
  openai: {
    label: "OpenAI",
    hint: "platform.openai.com → API keys",
    logo: "openai",
    placeholder: "sk-…",
  },
  openrouter: {
    label: "OpenRouter",
    hint: "openrouter.ai → Keys",
    logo: "openrouter",
    placeholder: "sk-or-…",
  },
  google: {
    label: "Google AI",
    hint: "aistudio.google.com → Get API key",
    logo: "google",
    placeholder: "AIza…",
  },
  typesafe: {
    label: "TypeSafe",
    hint: "typesafe.ai → API keys",
    logo: "typesafe",
    placeholder: "API key",
  },
  "claude-auth": {
    label: "Claude login",
    logo: "claude-code",
    hint: "Use Engines → Sign in with Claude. Or paste a token from `claude setup-token`.",
    placeholder: "sk-ant-oat01-…",
  },
  "codex-auth": {
    label: "Codex login",
    logo: "codex",
    hint: "Prefer Engines → Sign in to Codex. Or paste ~/.codex/auth.json from your own machine.",
    placeholder: '{ "tokens": … }',
  },
} satisfies Record<ApiKeyProvider, ProviderInfo>

/** Provider names with their logos, for the provider select's trigger. */
const PROVIDER_ITEMS = ApiKeyProvider.options.map((id) => ({
  value: id,
  label: (
    <>
      <EngineLogo engine={PROVIDERS[id].logo} />
      {PROVIDERS[id].label}
    </>
  ),
}))

/** Login files (a pasted auth.json) have no meaningful tail; keys show their last 4 characters. */
const LOGIN_PROVIDERS = new Set<ApiKeyProvider>(["codex-auth", "claude-auth"])

/** The key field's label for providers whose credential is not called a key. */
const KEY_LABEL: Partial<Record<ApiKeyProvider, string>> = {
  "codex-auth": "auth.json",
  "claude-auth": "Token",
}

/** The add-a-key form's fields. */
interface KeyDraft {
  provider: ApiKeyProvider
  key: string
}

const EMPTY_KEY: KeyDraft = { provider: "anthropic", key: "" }

/** Bring-your-own API keys. Keys are sealed in the hub; only the last 4 characters come back. */
export function ApiKeysPage() {
  const { userId, actions } = useHubActions()
  const alert = useAlert()
  const keys = useQuery(hubQueries.apiKeys(userId))

  const deletion = useActionMutation({
    mutationFn: actions.removeApiKey,
    loadingMessage: "Removing key…",
    successMessage: "Key removed",
    errorMessage: "Could not remove key",
  })

  // The key travels in the submitted values, never as a retained mutation variable.
  const save = useSecretMutation({
    mutationFn: actions.setApiKey,
    successMessage: "Key saved",
    errorMessage: "Could not save key",
  })

  const form = useAppForm({
    defaultValues: EMPTY_KEY,
    onSubmit: async ({ value, formApi }) => {
      await save.submit(value)
      formApi.reset({ provider: value.provider, key: "" })
    },
  })

  const provider = useSelector(form.store, (state) => state.values.provider)

  const saving = save.isPending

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

  return (
    <>
      <SettingsHeader
        title="API keys"
        description="Optional: add a provider's key to use its models; bots run on Workers AI without one."
      />
      {keys.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(keys.error, "Could not load API key status.")}
        </p>
      ) : null}
      <SettingsCard>
        {ApiKeyProvider.options.map((id) => {
          const stored = keys.data?.find((key) => key.provider === id)

          return (
            <SettingsRow
              key={id}
              leading={<EngineLogo engine={PROVIDERS[id].logo} />}
              title={PROVIDERS[id].label}
              status={
                stored ? (
                  <StoredStatus id={id} last4={stored.last4} addedAt={stored.addedAt} />
                ) : (
                  "Not set"
                )
              }
              control={
                stored ? (
                  <Button
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={deletion.isPending}
                    onClick={() => void onRemove(id)}
                  >
                    Remove
                  </Button>
                ) : null
              }
            />
          )
        })}
      </SettingsCard>

      <SettingsSection title="Add a key">
        <form
          className="grid gap-4 px-1"
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <div className="grid items-start gap-4 sm:grid-cols-[12rem_1fr]">
            <form.Field name="provider">
              {(field) => (
                <div className="grid gap-2">
                  <Label htmlFor="provider">Provider</Label>
                  <Select
                    value={field.state.value}
                    disabled={saving}
                    items={PROVIDER_ITEMS}
                    onValueChange={(value) => {
                      const parsed = ApiKeyProvider.safeParse(value)

                      if (parsed.success) field.handleChange(parsed.data)
                    }}
                  >
                    <SelectTrigger id="provider" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ApiKeyProvider.options.map((id) => (
                        <SelectItem key={id} value={id}>
                          <EngineLogo engine={PROVIDERS[id].logo} />
                          {PROVIDERS[id].label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </form.Field>
            <div className="grid gap-1.5">
              <form.AppField
                name="key"
                validators={{ onBlur: z.string().min(8, "Enter at least 8 characters.") }}
              >
                {(field) => (
                  <field.TextField
                    label={KEY_LABEL[provider] ?? "Key"}
                    type="password"
                    autoComplete="off"
                    placeholder={PROVIDERS[provider].placeholder}
                    aria-describedby="api-key-hint"
                    minLength={8}
                    required
                    readOnly={saving}
                  />
                )}
              </form.AppField>
              <p id="api-key-hint" className="text-xs text-muted-foreground">
                {PROVIDERS[provider].hint}
              </p>
            </div>
          </div>
          <Button type="submit" className="justify-self-end" disabled={saving}>
            {saving ? "Saving…" : "Save key"}
          </Button>
        </form>
      </SettingsSection>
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
