import { useSelector } from "@tanstack/react-form"
import { type Commitment, EditCommitmentInput } from "@vex/core/protocol/commitments"
import type { Bot } from "@vex/core/protocol/hub-socket"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { useUnsavedChanges } from "@/shared/hooks/use-unsaved-changes"
import { Button } from "@/shared/ui/button"
import { Pencil } from "@/shared/ui/icons"
import { Label } from "@/shared/ui/label"
import { QuietPicker } from "@/shared/ui/quiet-picker"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/shared/ui/select"

/**
 * Edit an open commitment: its title and finish condition, the bot responsible for it (a new bot
 * takes it over in its own chat), and its own quiet hours. Saving starts a new revision.
 */
export function CommitmentScope({
  item,
  stale,
  bots,
  onSaved,
}: {
  item: Commitment
  stale: boolean
  /** The bots that can take it over (not Vector). */
  bots: readonly Bot[]
  onSaved: (item: Commitment) => void
}) {
  const [editing, setEditing] = useState(false)

  if (!editing) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="ghost" disabled={stale} onClick={() => setEditing(true)}>
          <Pencil aria-hidden="true" /> Edit, reassign or set quiet hours
        </Button>
        {item.quietHours ? (
          <span className="text-xs text-muted-foreground">
            Quiet {item.quietHours.start}–{item.quietHours.end}
          </span>
        ) : null}
      </div>
    )
  }

  return (
    <ScopeForm
      item={item}
      stale={stale}
      bots={bots}
      onDone={(saved) => {
        setEditing(false)

        if (saved) onSaved(saved)
      }}
    />
  )
}

function ScopeForm({
  item,
  stale,
  bots,
  onDone,
}: {
  item: Commitment
  stale: boolean
  bots: readonly Bot[]
  onDone: (saved: Commitment | null) => void
}) {
  const { actions } = useHubActions()

  const edit = useActionMutation({
    mutationFn: actions.editCommitment,
    onSuccess: onDone,
    loadingMessage: "Saving…",
    successMessage: (saved) =>
      saved.botId === item.botId ? "Commitment saved" : "Commitment reassigned",
    errorMessage: "Could not save the commitment",
  })

  const form = useAppForm({
    defaultValues: {
      title: item.title,
      condition: item.condition,
      botId: String(item.botId),
      quietHours: item.quietHours,
    },
    onSubmit: async ({ value }) => {
      if (stale) return

      await edit.mutateAsync({
        id: item.id,
        revision: item.revision,
        title: value.title.trim(),
        condition: value.condition.trim(),
        botId: Number(value.botId),
        quietHours: value.quietHours,
      })
    },
  })

  const dirty = useSelector(form.store, (state) => !state.isDefaultValue)

  // A removed bot still shows, so the picker never looks empty for an orphaned commitment.
  const options = [
    ...bots.map((bot) => ({ value: String(bot.id), label: bot.name })),
    ...(bots.some((bot) => bot.id === item.botId)
      ? []
      : [{ value: String(item.botId), label: "Removed bot" }]),
  ]

  const busy = edit.isPending || stale

  useUnsavedChanges(dirty)

  return (
    <form
      className="grid gap-3 rounded-lg border p-3"
      aria-label="Edit commitment"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <form.AppField name="title" validators={{ onBlur: EditCommitmentInput.shape.title.unwrap() }}>
        {(field) => <field.TextField label="Title" maxLength={120} readOnly={busy} />}
      </form.AppField>
      <form.AppField
        name="condition"
        validators={{ onBlur: EditCommitmentInput.shape.condition.unwrap() }}
      >
        {(field) => (
          <field.Textarea label="Finished when" maxLength={2000} rows={2} readOnly={busy} />
        )}
      </form.AppField>
      <form.Field name="botId">
        {(field) => (
          <div className="grid gap-1.5">
            <Label>Responsible bot</Label>
            <Select
              value={field.state.value}
              items={options}
              disabled={busy}
              onValueChange={(value) => {
                if (value !== null) field.handleChange(value)
              }}
            >
              <SelectTrigger size="sm" className="w-56" aria-label="Responsible bot">
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                {options.map((option) => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <form.Subscribe selector={(state) => state.values.botId !== String(item.botId)}>
              {(moved) =>
                moved ? (
                  <p className="text-2xs text-muted-foreground">
                    The new bot takes over its checks in a chat of its own. A check still running on
                    the old bot is dropped.
                  </p>
                ) : null
              }
            </form.Subscribe>
          </div>
        )}
      </form.Field>
      <form.Field name="quietHours">
        {(field) => (
          <div className="grid justify-items-start gap-1.5">
            <QuietPicker
              value={field.state.value}
              onChange={field.handleChange}
              disabled={busy}
              label="No alerts for this commitment during these hours"
              hint={`Its alerts wait until they end, on ${item.timezone} time. Your own quiet hours still apply.`}
            />
          </div>
        )}
      </form.Field>
      <div className="flex gap-2">
        <Button type="submit" size="sm" variant="secondary" disabled={busy || !dirty}>
          Save
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={edit.isPending}
          onClick={() => onDone(null)}
        >
          Cancel
        </Button>
      </div>
    </form>
  )
}
