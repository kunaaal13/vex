import { SaveRoutineInput } from "@vex/core/routines/schema"
import { cn } from "cn"

import { RoutinePreview } from "@/entities/routine"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Button } from "@/shared/ui/button"
import { Gauge, History, Loader2, MessageCircleQuestion } from "@/shared/ui/icons"
import { pickerPillVariants } from "@/shared/ui/picker-pill"
import { QuietPicker } from "@/shared/ui/quiet-picker"
import { SchedulePicker } from "@/shared/ui/schedule-picker"
import { TimezonePicker } from "@/shared/ui/timezone-picker"

import { type RoutineDraft, toSaveInput } from "../../model/routine-draft"
import { WatchPicker } from "./watch-picker"

/** A pressed setting pill: the pill's look, its set ink, and the selected fill on a 3:1 edge. */
function togglePill(pressed: boolean): string {
  return cn(
    pickerPillVariants({ size: "setting" }),
    pressed ? "border-control-edge bg-selected" : null,
  )
}

/** A routine's fields and setting pills; saving sends the whole routine, then closes. */
export function RoutineForm({
  routineId,
  initial,
  onSave,
  onClose,
}: {
  /** The routine being edited; null creates one. */
  routineId: number | null
  initial: RoutineDraft
  onSave: (input: SaveRoutineInput) => Promise<void>
  onClose: () => void
}) {
  const save = useActionMutation({
    mutationFn: (draft: RoutineDraft) => onSave(toSaveInput(draft, routineId)),
    onSuccess: onClose,
    successMessage: routineId === null ? "Routine created" : "Routine saved",
    errorMessage: "Could not save routine",
  })

  const form = useAppForm({
    defaultValues: initial,
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
    },
  })

  const saving = save.isPending

  return (
    <form
      className="flex flex-col"
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <fieldset disabled={saving}>
        <div className="grid gap-3 px-6 pt-6">
          <form.Subscribe
            selector={(state) => ({
              schedule: state.values.schedule,
              quietHours: state.values.quietHours,
              timezone: state.values.timezone,
            })}
          >
            {(preview) => <RoutinePreview {...preview} />}
          </form.Subscribe>
          <form.AppField name="name" validators={{ onBlur: SaveRoutineInput.shape.name }}>
            {(field) => (
              <field.TextField
                label="Routine title"
                autoComplete="off"
                maxLength={80}
                placeholder="Routine title"
                required
              />
            )}
          </form.AppField>
          <form.AppField name="prompt" validators={{ onBlur: SaveRoutineInput.shape.prompt }}>
            {(field) => (
              <field.Textarea
                label="Prompt"
                placeholder="Add a prompt, e.g. summarise my open Linear issues due this week"
                required
                className="min-h-56"
              />
            )}
          </form.AppField>
        </div>
        <div className="mx-6 grid gap-1 border-t pt-3">
          <form.AppField name="stopWhen">
            {(field) => (
              <field.TextField
                label="Stop when (optional)"
                autoComplete="off"
                maxLength={500}
                placeholder="e.g. the PR is merged, or the price drops below ₹50,000"
              />
            )}
          </form.AppField>
        </div>
        <p className="mx-6 mt-3 border-t pt-3 text-xs text-muted-foreground">
          Runs in its own chat. While you are away the bot only reads; anything that needs your OK
          is skipped.
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-4">
          <div className="flex flex-wrap items-center gap-1">
            <form.Field name="schedule">
              {(field) => (
                <SchedulePicker value={field.state.value} onChange={field.handleChange} />
              )}
            </form.Field>
            <form.Field name="timezone">
              {(field) => (
                <TimezonePicker value={field.state.value} onChange={field.handleChange} />
              )}
            </form.Field>
            <form.Field name="quietHours">
              {(field) => <QuietPicker value={field.state.value} onChange={field.handleChange} />}
            </form.Field>
            <form.Field name="watch">
              {(field) => <WatchPicker value={field.state.value} onChange={field.handleChange} />}
            </form.Field>
            <form.Field name="checkIn">
              {(field) => (
                <Button
                  type="button"
                  variant="ghost"
                  aria-pressed={field.state.value}
                  data-set={field.state.value ? "" : undefined}
                  className={togglePill(field.state.value)}
                  onClick={() => field.handleChange(!field.state.value)}
                >
                  <MessageCircleQuestion aria-hidden="true" />
                  {field.state.value ? "Check-in: speaks only if useful" : "Check-in"}
                </Button>
              )}
            </form.Field>
            <form.Field name="missed">
              {(field) => (
                <Button
                  type="button"
                  variant="ghost"
                  aria-pressed={field.state.value === "run"}
                  data-set={field.state.value === "run" ? "" : undefined}
                  title="A run due while the bot was asleep or down: skip it, or run it once when the bot is back"
                  className={togglePill(field.state.value === "run")}
                  onClick={() => field.handleChange(field.state.value === "run" ? "skip" : "run")}
                >
                  <History aria-hidden="true" />
                  {field.state.value === "run" ? "Missed runs: run late" : "Missed runs: skip"}
                </Button>
              )}
            </form.Field>
            <form.Field name="onLimit">
              {(field) => (
                <Button
                  type="button"
                  variant="ghost"
                  aria-pressed={field.state.value === "skip"}
                  data-set={field.state.value === "skip" ? "" : undefined}
                  title="A run stopped by the engine's usage limit: run it again once the limit resets, or skip it"
                  className={togglePill(field.state.value === "skip")}
                  onClick={() => field.handleChange(field.state.value === "skip" ? "wait" : "skip")}
                >
                  <Gauge aria-hidden="true" />
                  {field.state.value === "skip"
                    ? "Usage limit: skip the run"
                    : "Usage limit: run after reset"}
                </Button>
              )}
            </form.Field>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
              {routineId === null ? "Create" : "Save"}
            </Button>
          </div>
        </div>
      </fieldset>
    </form>
  )
}
