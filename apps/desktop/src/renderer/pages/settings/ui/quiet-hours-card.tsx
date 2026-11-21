import { useQuery } from "@tanstack/react-query"
import type { NotificationSettings } from "@vex/core/notify/schema"
import { errorMessage } from "@vex/core/utils/errors"
import { useId } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { browserTimezone } from "@/shared/lib/timezone"
import { Button } from "@/shared/ui/button"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"
import { ErrorState, LoadingState } from "@/shared/ui/state-view"
import { Switch } from "@/shared/ui/switch"

/** Quiet hours: when alerts wait for the morning and plain updates are not sent. */
export function QuietHoursCard() {
  const { userId } = useHubActions()
  const settings = useQuery(hubQueries.notificationSettings(userId))

  return (
    <SettingsSection title="Quiet hours">
      {settings.data ? <QuietHoursForm settings={settings.data} /> : null}
      {!settings.data && settings.isError ? (
        <ErrorState
          message="Couldn't load quiet hours."
          onRetry={() => void settings.refetch()}
          retrying={settings.isFetching}
        />
      ) : null}
      {!settings.data && !settings.isError ? (
        <LoadingState>Loading quiet hours…</LoadingState>
      ) : null}
    </SettingsSection>
  )
}

/** The quiet-hours form, mounted once the saved settings are loaded. */
function QuietHoursForm({ settings }: { settings: NotificationSettings }) {
  const { actions } = useHubActions()
  const id = useId()

  const save = useActionMutation({
    mutationFn: actions.setNotificationSettings,
    loadingMessage: "Saving quiet hours…",
    successMessage: "Quiet hours saved",
    errorMessage: "Could not save quiet hours",
  })

  const form = useAppForm({
    defaultValues: {
      on: settings.quietHours !== null,
      start: settings.quietHours?.start ?? "22:00",
      end: settings.quietHours?.end ?? "08:00",
      timezone: settings.quietHours === null ? browserTimezone() : settings.timezone,
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        timezone: value.timezone.trim(),
        quietHours: value.on ? { start: value.start, end: value.end } : null,
      })
    },
  })

  const busy = save.isPending

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        void form.handleSubmit().catch(() => undefined)
      }}
    >
      <SettingsCard>
        <form.Field name="on">
          {(field) => (
            <SettingsRow
              title={<label htmlFor={`${id}-on`}>Hold alerts during quiet hours</label>}
              description="Alerts wait until they end and updates are not sent; bots keep working."
              control={
                <Switch
                  id={`${id}-on`}
                  checked={field.state.value}
                  disabled={busy}
                  onCheckedChange={field.handleChange}
                />
              }
            />
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values.on}>
          {(on) =>
            on ? (
              <div className="grid gap-4 p-4 sm:grid-cols-3">
                <form.Field name="start">
                  {(field) => (
                    <div className="grid gap-2">
                      <Label htmlFor={`${id}-start`}>From</Label>
                      <Input
                        id={`${id}-start`}
                        type="time"
                        className="tabular-nums"
                        value={field.state.value}
                        disabled={busy}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </div>
                  )}
                </form.Field>
                <form.Field name="end">
                  {(field) => (
                    <div className="grid gap-2">
                      <Label htmlFor={`${id}-end`}>Until</Label>
                      <Input
                        id={`${id}-end`}
                        type="time"
                        className="tabular-nums"
                        value={field.state.value}
                        disabled={busy}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </div>
                  )}
                </form.Field>
                <form.Field name="timezone">
                  {(field) => (
                    <div className="grid gap-2">
                      <Label htmlFor={`${id}-zone`}>Timezone</Label>
                      <Input
                        id={`${id}-zone`}
                        value={field.state.value}
                        disabled={busy}
                        placeholder="Asia/Kolkata"
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </div>
                  )}
                </form.Field>
              </div>
            ) : null
          }
        </form.Subscribe>
        <form.Subscribe selector={(state) => state.values}>
          {(values) => {
            const saved = settings.quietHours
            const changed =
              values.on !== (saved !== null) ||
              (values.on &&
                (values.start !== saved?.start ||
                  values.end !== saved?.end ||
                  values.timezone.trim() !== settings.timezone))

            return changed ? (
              <div className="flex justify-end px-4 py-3">
                <Button type="submit" disabled={busy}>
                  Save
                </Button>
              </div>
            ) : null
          }}
        </form.Subscribe>
      </SettingsCard>
    </form>
  )
}
