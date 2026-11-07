import { ApiKeyProvider } from "@kriyabot/protocol/hub-socket"
import { errorMessage } from "@kriyabot/shared/errors"
import { type FormEvent, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
import { useAlert } from "@/shared/ui/alert"
import { Badge } from "@/shared/ui/badge"
import { EngineLogo, LogoTile } from "@/shared/ui/brand-logo"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

import { SettingsHeader } from "./settings-layout"

/** Each provider's name, where to get its key, and the engine whose logo it wears. */
const PROVIDERS: Record<ApiKeyProvider, { label: string; hint: string; logo: string }> = {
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
}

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

/** Bring-your-own API keys. Keys are sealed in the hub; only the last 4 characters come back. */
export function ApiKeysPage() {
  const { state, actions } = useHub()
  const alert = useAlert()

  async function onRemove(provider: ApiKeyProvider) {
    const remove = await alert.confirm({
      title: `Remove the ${PROVIDERS[provider].label} key?`,
      description: "Bots on this engine stop working until you add it again.",
      destructive: true,
      confirmLabel: "Remove key",
    })

    if (!remove) return

    await actions.removeApiKey(provider)
  }

  const [provider, setProvider] = useState<ApiKeyProvider>("anthropic")
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const formElement = event.currentTarget
    const form = new FormData(formElement)

    setSaving(true)
    setError(null)

    try {
      await actions.setApiKey({ provider, key: formText(form, "key") })

      formElement.reset()
    } catch (cause) {
      setError(errorMessage(cause, "Could not save the key"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <SettingsHeader
        karta="Do I need an API key? Help me decide"
        title="API keys"
        description="Optional. Bots run on Workers AI without any key; add a provider's key to use its models. Keys are encrypted for your account and never shown again."
      />
      <div className="grid gap-6">
        <ul className="divide-y rounded-xl border">
          {ApiKeyProvider.options.map((id) => {
            const stored = state.apiKeys?.find((key) => key.provider === id)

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
            <form className="grid gap-4" onSubmit={(event) => void onSave(event)}>
              <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
                <div className="grid gap-2">
                  <Label htmlFor="provider">Provider</Label>
                  <Select
                    value={provider}
                    items={PROVIDER_ITEMS}
                    onValueChange={(value) => {
                      const parsed = ApiKeyProvider.safeParse(value)

                      if (parsed.success) setProvider(parsed.data)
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
                <div className="grid gap-2">
                  <Label htmlFor="key">{KEY_LABEL[provider] ?? "Key"}</Label>
                  <Input
                    id="key"
                    name="key"
                    type="password"
                    autoComplete="off"
                    minLength={8}
                    required
                  />
                </div>
              </div>
              {error ? <p className="text-sm text-destructive">{error}</p> : null}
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
