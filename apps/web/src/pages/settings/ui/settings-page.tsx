import { ApiKeyProvider } from "@kriyabot/protocol/hub-socket"
import { type FormEvent, useState } from "react"

import { useHub } from "@/shared/api/hub"
import { formText } from "@/shared/lib/form-data"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"

import { EnginesCard } from "./engines-card"
import { McpServersCard } from "./mcp-servers-card"

const PROVIDER_LABELS: Record<ApiKeyProvider, string> = {
  anthropic: "Anthropic",
  openai: "OpenAI",
  openrouter: "OpenRouter",
  google: "Google AI",
  "claude-code": "Claude Code token (subscription)",
  "codex-auth": "Codex login (ChatGPT plan auth.json)",
}

/** Basic settings: bring-your-own API keys. Keys are sealed in the hub; only the last 4 characters come back. */
export function SettingsPage() {
  const { state, actions } = useHub()
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function onSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    const formElement = event.currentTarget
    const form = new FormData(formElement)
    const provider = ApiKeyProvider.safeParse(formText(form, "provider"))

    if (!provider.success) return

    setSaving(true)
    setError(null)

    try {
      await actions.setApiKey({ provider: provider.data, key: formText(form, "key") })

      formElement.reset()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the key")
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="mx-auto grid w-full max-w-xl gap-6 overflow-y-auto p-4 sm:p-8">
      <Card>
        <CardHeader>
          <CardTitle>API keys</CardTitle>
          <CardDescription>
            Optional. Bots run on Workers AI without any key; add one to use that provider's models.
            For Claude Code, run <code>claude setup-token</code> and paste the token it prints. For
            Codex, run <code>codex login</code> and paste the contents of{" "}
            <code>~/.codex/auth.json</code>.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6">
          <ul className="grid gap-2">
            {ApiKeyProvider.options.map((provider) => {
              const stored = state.apiKeys?.find((key) => key.provider === provider)

              return (
                <li
                  key={provider}
                  className="flex items-center justify-between rounded-lg border p-3"
                >
                  <span className="text-sm font-medium">{PROVIDER_LABELS[provider]}</span>
                  {stored ? (
                    <span className="flex items-center gap-3">
                      <code className="text-xs text-muted-foreground">••••{stored.last4}</code>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => void actions.removeApiKey(provider)}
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

          <form className="grid gap-4" onSubmit={(event) => void onSave(event)}>
            <div className="grid gap-2">
              <Label htmlFor="provider">Provider</Label>
              <select
                id="provider"
                name="provider"
                className="h-9 rounded-md border bg-transparent px-3 text-sm"
              >
                {ApiKeyProvider.options.map((provider) => (
                  <option key={provider} value={provider}>
                    {PROVIDER_LABELS[provider]}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="key">Key</Label>
              <Input
                id="key"
                name="key"
                type="password"
                autoComplete="off"
                minLength={8}
                required
              />
            </div>
            {error ? <p className="text-sm text-destructive">{error}</p> : null}
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Save key"}
            </Button>
          </form>
        </CardContent>
      </Card>
      <McpServersCard />
      <EnginesCard />
    </main>
  )
}
