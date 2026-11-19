import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"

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
          ? "Sent. If nothing showed, allow Vex in System Settings → Notifications."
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
        description="When bots may interrupt you, and what Vex has sent lately."
      />
      <SettingsSection title="This computer">
        <SettingsCard>
          <SettingsRow
            title="Send a test notification"
            description="It should appear on this computer a moment after you press it."
            control={
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void onTest()}>
                {busy ? "Sending…" : "Send test"}
              </Button>
            }
          >
            {message ? (
              <output className="block pt-3 text-md text-muted-foreground">{message}</output>
            ) : null}
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <QuietHoursCard />
      <NotificationHistoryCard />
    </>
  )
}
