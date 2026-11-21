import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { Bot } from "@vex/core/bots/schema"
import { placementText } from "@vex/core/tools/secrets"
import { errorMessage } from "@vex/core/utils/errors"
import { SECRET_MIN_LENGTH, type SecretSummary, SecretValue } from "@vex/core/vault/schema"
import { useState } from "react"

import { botQueries } from "@/shared/api/bot-queries"
import { useBotSecretActions } from "@/shared/api/bot-secrets"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useSecretMutation } from "@/shared/hooks/use-secret-mutation"
import { useAlert } from "@/shared/ui/alert"
import { Button } from "@/shared/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog"
import { KeyRound } from "@/shared/ui/icons"
import { SettingsList, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { EmptyState, ErrorState, LoadingState } from "@/shared/ui/state-view"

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
    successMessage: "Key deleted",
    errorMessage: "Could not delete the key",
  })

  const secrets = list.data ?? []

  async function onDelete(secret: SecretSummary) {
    const remove = await alert.confirm({
      title: `Delete ${secret.name}?`,
      description: "The bot can no longer call that API until it asks you for the key again.",
      destructive: true,
      confirmLabel: "Delete key",
    })

    if (!remove) return

    deletion.mutate(secret.name)
  }

  return (
    <SettingsSection
      title="Secrets"
      description="API keys you gave this bot when it asked. Each is encrypted and sent only to its own address; the bot never sees the value."
    >
      <div className="grid gap-3">
        {list.isError && !list.data ? (
          <ErrorState
            message="Couldn't load keys."
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : null}
        {list.isPending ? <LoadingState>Loading keys…</LoadingState> : null}
        {list.isSuccess && secrets.length === 0 ? (
          <EmptyState
            title="No keys yet"
            description="When the bot needs one for an API, it asks on a card in the chat."
          />
        ) : null}
        {secrets.length > 0 ? (
          <SettingsList>
            {secrets.map((secret) => {
              const origin = `${secret.origin} · ${placementText(secret.placement)}`

              return (
                <li key={secret.name}>
                  <SettingsRow
                    icon={<KeyRound aria-hidden="true" />}
                    title={
                      <span className="block truncate" title={secret.name}>
                        {secret.name}
                      </span>
                    }
                    status={
                      <span className="block truncate" title={origin}>
                        {origin}
                      </span>
                    }
                    control={
                      <>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={deletion.isPending}
                          onClick={() => setReplacing(secret)}
                        >
                          Replace…
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-muted-foreground hover:text-destructive"
                          aria-label={`Delete ${secret.name}…`}
                          disabled={deletion.isPending}
                          onClick={() => void onDelete(secret)}
                        >
                          Delete…
                        </Button>
                      </>
                    }
                  />
                </li>
              )
            })}
          </SettingsList>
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
      </div>
    </SettingsSection>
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
