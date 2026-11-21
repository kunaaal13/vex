import { errorMessage } from "@vex/core/shared/errors"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { desktopBridge } from "@/shared/lib/desktop"
import { Button } from "@/shared/ui/button"
import { PageHeader } from "@/shared/ui/page-header"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"

import { NotificationHistoryCard } from "./notification-history-card"
import { QuietHoursCard } from "./quiet-hours-card"
import { WebNotificationsRows } from "./web-notifications-card"

/** Notifications: a test on this computer, when bots may interrupt, and what was sent lately. */
export function NotificationsPage() {
  const { actions, userId } = useHubActions()
  const web = !desktopBridge()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  async function onTest() {
    setBusy(true)
    setMessage(null)

    try {
      const { sent } = await actions.testPush()

      setMessage(
        sent > 0
          ? "Sent. Check your system notification settings if you did not see it."
          : "Vex could not deliver the test. Check your connection and try again.",
      )
    } catch (cause) {
      setMessage(errorMessage(cause, "Could not send a test"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeader
        title="Notifications"
        description="When bots may interrupt you, and what Vex has sent lately."
      />
      <SettingsSection title="This device">
        <SettingsCard>
          {web ? <WebNotificationsRows userId={userId} key={userId} /> : null}
          <SettingsRow
            title="Send a test notification"
            description="Send a test to your open apps and devices with notifications on."
            control={
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void onTest()}>
                {busy ? "Sending…" : "Send test"}
              </Button>
            }
          >
            {/* Mounted empty so a screen reader hears the result when it arrives. */}
            <output className="block text-md text-muted-foreground not-empty:pt-3">
              {message}
            </output>
          </SettingsRow>
        </SettingsCard>
      </SettingsSection>
      <QuietHoursCard />
      <NotificationHistoryCard />
    </>
  )
}
