import { errorMessage } from "@kriyabot/shared/errors"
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
          ? "Sent. If nothing showed, allow notifications for Kriya in System Settings → Notifications."
          : "Kriya could not reach this computer. Check your connection and try again.",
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
        description="Kriya tells you on this computer when a bot is waiting for your OK."
      />
      <SettingsSection title="This computer">
        <SettingsCard>
          <SettingsRow
            title="Test notification"
            description="Check that notifications show up here."
            control={
              <Button variant="outline" disabled={busy} onClick={() => void onTest()}>
                Send a test
              </Button>
            }
          >
            {message ? (
              <output className="block pt-2 text-sm text-muted-foreground">{message}</output>
            ) : null}
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <QuietHoursCard />
      <NotificationHistoryCard />
    </>
  )
}
