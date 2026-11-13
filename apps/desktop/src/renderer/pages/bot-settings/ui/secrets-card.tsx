import type { Bot } from "@kriyabot/protocol/hub-socket"
import { SECRET_MIN_LENGTH, type SecretSummary, SecretValue } from "@kriyabot/protocol/secrets"
import { errorMessage } from "@kriyabot/shared/errors"
import { placementText } from "@kriyabot/tools/secrets"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"

import { botQueries } from "@/shared/api/bot-queries"
import { useBotSecretActions } from "@/shared/api/bot-secrets"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useSecretMutation } from "@/shared/hooks/use-secret-mutation"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { KeyRound } from "@/shared/ui/icons"

/**
 * The API keys the user gave this bot on its secret cards: names and the one address each is
 * sent to, never the values. Replace sets a new value; Delete forgets it.
 */
export function SecretsCard({ userId, bot }: { userId: string; bot: Bot }) {
  const alert = useAlert()
  const actions = useBotSecretActions(bot.id)
  const queryClient = useQueryClient()

  const query = botQueries.secrets(userId, bot.id)

  const list = useQuery(query)

  const [replacing, setReplacing] = useState<SecretSummary | null>(null)

  const reload = () => queryClient.invalidateQueries({ queryKey: query.queryKey })

  const deletion = useActionMutation({
    mutationFn: async (name: string) => {
      await actions.remove(name)
      await reload()
    },
    successMessage: "Secret deleted",
    errorMessage: "Could not delete the secret",
  })

  const secrets = list.data ?? []

  async function onDelete(secret: SecretSummary) {
    const remove = await alert.confirm({
      title: `Delete ${secret.name}?`,
      description: "The bot can no longer call that API until it asks you for the key again.",
      destructive: true,
      confirmLabel: "Delete",
    })

    if (!remove) return

    deletion.mutate(secret.name)
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Secrets</CardTitle>
        <CardDescription>
          API keys you gave this bot when it asked. Each is encrypted and sent only to its own
          address; the bot never sees the value.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {list.error ? (
          <p role="alert" className="text-sm text-destructive">
            {errorMessage(list.error, "Could not load secrets. Try again.")}
          </p>
        ) : null}
        {list.isSuccess && secrets.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            None yet. When the bot needs a key for an API, it asks on a card in the chat.
          </p>
        ) : null}
        {secrets.length > 0 ? (
          <ul className="divide-y rounded-xl border">
            {secrets.map((secret) => (
              <li key={secret.name} className="flex flex-wrap items-center gap-3 px-3 py-2.5">
                <KeyRound className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <div className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-sm font-medium">{secret.name}</span>
                  <span className="truncate text-xs text-muted-foreground">
                    {secret.origin} · {placementText(secret.placement)}
                  </span>
                </div>
                <span className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={deletion.isPending}
                    onClick={() => setReplacing(secret)}
                  >
                    Replace
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-muted-foreground hover:text-destructive"
                    disabled={deletion.isPending}
                    onClick={() => void onDelete(secret)}
                  >
                    Delete
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        ) : null}
        <ReplaceSecretDialog
          secret={replacing}
          onClose={() => setReplacing(null)}
          onReplace={async (name, value) => {
            await actions.replace({ name, value })
            setReplacing(null)
            await reload()
          }}
        />
      </CardContent>
    </Card>
  )
}

function ReplaceSecretDialog({
  secret,
  onClose,
  onReplace,
}: {
  secret: SecretSummary | null
  onClose: () => void
  onReplace: (name: string, value: string) => Promise<void>
}) {
  // The value travels in the submitted form values, never as a retained mutation variable.
  const save = useSecretMutation({
    mutationFn: (input: { name: string; value: string }) => onReplace(input.name, input.value),
    successMessage: "Secret replaced",
    errorMessage: "Could not replace the secret",
  })

  const form = useAppForm({
    defaultValues: { value: "" },
    onSubmit: async ({ value, formApi }) => {
      if (!secret) return

      await save.submit({ name: secret.name, value: value.value })
      formApi.reset({ value: "" })
    },
  })

  const saving = save.isPending

  return (
    <Dialog open={secret !== null} onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Replace {secret?.name}</DialogTitle>
          <DialogDescription>
            The new value is sent only to {secret?.origin}, the same way as before.
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            void form.handleSubmit().catch(() => undefined)
          }}
        >
          <form.AppField name="value" validators={{ onBlur: SecretValue }}>
            {(field) => (
              <field.TextField
                label="New value"
                type="password"
                autoComplete="off"
                spellCheck={false}
                minLength={SECRET_MIN_LENGTH}
                required
                readOnly={saving}
              />
            )}
          </form.AppField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : "Replace"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
