import { ApiKeyProvider } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { useSelector } from "@tanstack/react-form"
import { useQuery } from "@tanstack/react-query"
import { z } from "zod"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useSecretMutation } from "@/shared/hooks/use-secret-mutation"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { EngineLogo, LogoTile } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import { Label } from "@/shared/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

import { SettingsHeader } from "./settings-layout"

/** What the page shows for one key provider. */
interface ProviderInfo {
  label: string
  hint: string
  logo: string
}

/** Each provider's name, where to get its key, and the engine whose logo it wears. */
const PROVIDERS = {
  anthropic: { label: "Anthropic", hint: "console.anthropic.com → API keys", logo: "anthropic" },
  openai: { label: "OpenAI", hint: "platform.openai.com → API keys", logo: "openai" },
  openrouter: { label: "OpenRouter", hint: "openrouter.ai → Keys", logo: "openrouter" },
  google: { label: "Google AI", hint: "aistudio.google.com → Get API key", logo: "google" },
  "claude-auth": {
    label: "Claude login",
    logo: "claude-code",
    hint: "Use Engines → Sign in with Claude. Or paste a token from `claude setup-token`.",
  },
  "codex-auth": {
    label: "Codex login",
    logo: "codex",
    hint: "Prefer Engines → Sign in to Codex. Or paste ~/.codex/auth.json from your own machine.",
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
        description="Optional. Bots run on Workers AI without any key; add a provider's key to use its models. Keys are encrypted for your account and never shown again."
      />
      {keys.error ? (
        <p role="alert" className="text-sm text-destructive">
          {errorMessage(keys.error, "Could not load API key status.")}
        </p>
      ) : null}
      <div className="grid gap-6">
        <ul className="divide-y rounded-xl border">
          {ApiKeyProvider.options.map((id) => {
            const stored = keys.data?.find((key) => key.provider === id)

            return (
              <li key={id} className="flex items-center gap-3 px-4 py-3">
                <LogoTile className="size-9">
                  <EngineLogo engine={PROVIDERS[id].logo} />
                </LogoTile>
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="text-sm font-medium">{PROVIDERS[id].label}</span>
                  {stored ? (
                    <span className="text-xs text-muted-foreground">
                      Added {new Date(stored.addedAt).toLocaleDateString()}
                    </span>
                  ) : null}
                </div>
                {stored ? (
                  <span className="flex items-center gap-2">
                    <Badge variant="secondary">
                      {LOGIN_PROVIDERS.has(id) ? "Saved" : `••••${stored.last4}`}
                    </Badge>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="text-muted-foreground hover:text-destructive"
                      disabled={deletion.isPending}
                      onClick={() => void onRemove(id)}
                    >
                      Remove
                    </Button>
                  </span>
                ) : (
                  <span className="text-xs text-muted-foreground">Not set</span>
                )}
              </li>
            )
          })}
        </ul>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Add or replace a key</CardTitle>
            <CardDescription>{PROVIDERS[provider].hint}</CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="grid gap-4"
              onSubmit={(event) => {
                event.preventDefault()
                void form.handleSubmit().catch(() => undefined)
              }}
            >
              <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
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
                <form.AppField
                  name="key"
                  validators={{ onBlur: z.string().min(8, "Enter at least 8 characters.") }}
                >
                  {(field) => (
                    <field.TextField
                      label={KEY_LABEL[provider] ?? "Key"}
                      type="password"
                      autoComplete="off"
                      minLength={8}
                      required
                      readOnly={saving}
                    />
                  )}
                </form.AppField>
              </div>
              <Button type="submit" className="justify-self-end" disabled={saving}>
                {saving ? "Saving…" : "Save key"}
              </Button>
            </form>
          </CardContent>
        </Card>
      </div>
    </>
  )
}
