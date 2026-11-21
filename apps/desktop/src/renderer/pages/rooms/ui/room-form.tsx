import type { Bot } from "@vex/core/bots/schema"
import { engineById } from "@vex/core/engines/catalog"
import { CreateRoomInput } from "@vex/core/rooms/schema"
import { type ReactNode } from "react"

import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { BotAvatar } from "@/shared/ui/bot-avatar"
import { Button } from "@/shared/ui/button"
import { FieldErrors } from "@/shared/ui/form-field"
import { Loader2 } from "@/shared/ui/icons"
import { SettingsCard, SettingsSection } from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

/** Where the form sits: a dialog (scrolling body over a footer) or a page (one column, wide submit). */
type RoomFormPlacement = "dialog" | "page"

interface PlacementLook {
  form: string
  body: string
  submit: string
  submitSize: "default" | "lg"
}

const PLACEMENT = {
  dialog: {
    form: "flex min-h-0 flex-1 flex-col",
    body: "grid min-h-0 flex-1 content-start gap-4 overflow-y-auto overscroll-contain px-5 py-4",
    submit: "",
    submitSize: "default",
  },
  page: { form: "grid gap-6", body: "grid gap-6", submit: "w-full", submitSize: "lg" },
} satisfies Record<RoomFormPlacement, PlacementLook>

/** How a room behaves, said once: the room form and the empty room both say it. */
export const ROOM_BEHAVIOUR = "Each bot answers in turn. Use @ to ask just one."

/** The engine's short name ("Codex", "Claude Code") for a bot's row. */
const engineName = (bot: Bot) => engineById(bot.engineId)?.label.split(" (")[0] ?? bot.engineId

/**
 * A room's name and members, each bot switched in or out. `aside` sits at the start of the
 * footer (the edit dialog's Delete). On a page the footer becomes one full-width submit.
 */
export function RoomForm({
  bots,
  initial,
  submitLabel,
  successMessage = "Room saved",
  onSubmit,
  onCancel,
  aside,
  placement = "dialog",
}: {
  bots: Bot[]
  initial: { name: string; botIds: number[] }
  submitLabel: string
  /** The toast after a save ("Room created" for a new room). */
  successMessage?: string
  onSubmit: (input: { name: string; botIds: number[] }) => Promise<void>
  onCancel?: (() => void) | undefined
  aside?: ReactNode
  placement?: RoomFormPlacement
}) {
  const save = useActionMutation({
    mutationFn: (value: CreateRoomInput) => onSubmit(CreateRoomInput.parse(value)),
    successMessage,
    errorMessage: "Could not save room",
  })

  const form = useAppForm({
    defaultValues: initial,
    validators: { onChange: CreateRoomInput },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
    },
  })

  const busy = save.isPending
  const look = PLACEMENT[placement]

  const submit = (
    <form.Subscribe
      selector={(state) => [state.canSubmit, state.isDefaultValue, state.isSubmitting]}
    >
      {([canSubmit, unchanged, submitting]) => (
        <Button
          type="submit"
          size={look.submitSize}
          className={look.submit}
          disabled={!canSubmit || unchanged || submitting}
        >
          {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
          {submitLabel}
        </Button>
      )}
    </form.Subscribe>
  )

  return (
    <form
      className={look.form}
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <div className={look.body}>
        <form.AppField name="name">
          {(field) => (
            <field.TextField
              label="Name"
              maxLength={60}
              placeholder="Launch planning"
              autoComplete="off"
              required
              readOnly={busy}
            />
          )}
        </form.AppField>

        <SettingsSection title="Members" className="not-first:mt-0">
          <form.Field name="botIds">
            {(field) => (
              <>
                <SettingsCard>
                  {bots.map((bot) => (
                    <div key={bot.id} className="flex items-center gap-2.5 px-3 py-2">
                      <BotAvatar avatar={bot.avatar} size={24} />
                      <span className="min-w-0 flex-1 truncate text-md font-medium">
                        {bot.name}
                      </span>
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {engineName(bot)}
                      </span>
                      <Switch
                        aria-label={`${bot.name} is in this room`}
                        checked={field.state.value.includes(bot.id)}
                        disabled={busy}
                        onBlur={field.handleBlur}
                        onCheckedChange={(on) =>
                          field.handleChange(
                            on
                              ? [...field.state.value, bot.id]
                              : field.state.value.filter((id) => id !== bot.id),
                          )
                        }
                      />
                    </div>
                  ))}
                </SettingsCard>
                <FieldErrors errors={field.state.meta.errors} />
              </>
            )}
          </form.Field>
          <p className="px-1 text-xs text-muted-foreground">
            Pick at least one bot. {ROOM_BEHAVIOUR}
          </p>
        </SettingsSection>
      </div>

      {placement === "page" ? (
        submit
      ) : (
        <div className="flex shrink-0 items-center gap-2 border-t border-border-light px-5 py-3">
          {aside}
          <span className="flex-1" />
          {onCancel ? (
            <Button type="button" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          ) : null}
          {submit}
        </div>
      )}
    </form>
  )
}
