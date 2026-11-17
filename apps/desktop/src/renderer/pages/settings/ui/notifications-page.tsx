import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"

import { NotificationHistoryCard } from "./notification-history-card"
import { QuietHoursCard } from "./quiet-hours-card"
import { SettingsHeader } from "./settings-layout"

/** Notifications: a test on this computer, when bots may interrupt, and what was sent lately. */
export function NotificationsPage() {
  const { actions } = useHubActions()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function onTest() {
    setBusy(true)
    setMessage(null)

    try {
      const { sent } = await actions.testPush()

      setMessage(
        sent > 0
          ? "Sent. If nothing showed, allow notifications for Vex in System Settings → Notifications."
          : "Vex could not reach this computer. Check your connection and try again.",
      )
    } catch (cause) {
      setMessage(errorMessage(cause, "Could not send a test"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <SettingsHeader
        title="Notifications"
        action={
          <Button variant="outline" size="sm" disabled={busy} onClick={() => void onTest()}>
            Send test
          </Button>
        }
      />
      <output
        aria-live="polite"
        className={`block text-sm text-muted-foreground${message ? " mb-4" : ""}`}
      >
        {message}
      </output>
      <QuietHoursCard />
      <NotificationHistoryCard />
    </>
  )
}
