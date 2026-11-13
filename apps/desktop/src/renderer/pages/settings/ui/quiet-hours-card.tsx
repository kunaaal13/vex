import type { NotificationSettings } from "@kriyabot/protocol/notifications"
import { errorMessage } from "@kriyabot/shared/errors"
import { useQuery } from "@tanstack/react-query"
import { useId } from "react"

import { useHubActions } from "@/shared/api/hub"
import { hubQueries } from "@/shared/api/hub-queries"
import { useActionMutation } from "@/shared/hooks/use-action-mutation"
import { useAppForm } from "@/shared/hooks/use-app-form"
import { Button } from "@/shared/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card"
import { Moon } from "@/shared/ui/icons"
import { Input } from "@/shared/ui/input"
import { Label } from "@/shared/ui/label"
import { Switch } from "@/shared/ui/switch"

/** The browser's timezone, the default before the user picks one. */
const browserTimezone = () => Intl.DateTimeFormat().resolvedOptions().timeZone

/** Quiet hours: when alerts wait for the morning and plain updates are not sent. */
export function QuietHoursCard() {
  const { userId } = useHubActions()
  const settings = useQuery(hubQueries.notificationSettings(userId))

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-3 text-base">
          <Moon className="size-4" aria-hidden="true" />
          Quiet hours
        </CardTitle>
        <CardDescription>
          Alerts that need you wait until quiet hours end; updates are not sent. Bots keep working.
        </CardDescription>
      </CardHeader>
      {settings.data ? (
        <QuietHoursForm settings={settings.data} />
      ) : (
        <CardContent>
          <p className="text-sm text-muted-foreground">
            {settings.error
              ? errorMessage(settings.error, "Could not load quiet hours.")
              : "Loading…"}
          </p>
        </CardContent>
      )}
    </Card>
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
      <CardContent className="grid gap-4">
        <form.Field name="on">
          {(field) => (
            <div className="flex items-center justify-between gap-4">
              <Label htmlFor={`${id}-on`}>Hold alerts during quiet hours</Label>
              <Switch
                id={`${id}-on`}
                checked={field.state.value}
                disabled={busy}
                onCheckedChange={field.handleChange}
              />
            </div>
          )}
        </form.Field>
        <form.Subscribe selector={(state) => state.values.on}>
          {(on) =>
            on ? (
              <div className="grid gap-4 sm:grid-cols-3">
                <form.Field name="start">
                  {(field) => (
                    <div className="grid gap-1.5">
                      <Label htmlFor={`${id}-start`}>From</Label>
                      <Input
                        id={`${id}-start`}
                        type="time"
                        value={field.state.value}
                        disabled={busy}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </div>
                  )}
                </form.Field>
                <form.Field name="end">
                  {(field) => (
                    <div className="grid gap-1.5">
                      <Label htmlFor={`${id}-end`}>Until</Label>
                      <Input
                        id={`${id}-end`}
                        type="time"
                        value={field.state.value}
                        disabled={busy}
                        onChange={(event) => field.handleChange(event.target.value)}
                      />
                    </div>
                  )}
                </form.Field>
                <form.Field name="timezone">
                  {(field) => (
                    <div className="grid gap-1.5">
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
      </CardContent>
      <CardFooter className="mt-4">
        <Button type="submit" size="sm" disabled={busy}>
          Save quiet hours
        </Button>
      </CardFooter>
    </form>
  )
}
