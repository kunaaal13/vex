import { errorMessage } from "@kriyabot/shared/errors"
import { BellRing } from "lucide-react"
import { useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { Button } from "@/shared/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card"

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
          ? "Sent. If nothing showed, allow notifications for Kriyabot in System Settings → Notifications."
          : "Kriyabot could not reach this computer. Check your connection and try again.",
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
        description="Kriyabot tells you when a bot is waiting for your OK and its chat is not open, and reminds you if it is still waiting 4 hours later. Notifications show on this computer while Kriyabot runs, even with its window closed."
      />
      <div className="grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-3 text-base">
              <BellRing className="size-5" aria-hidden="true" />
              This computer
            </CardTitle>
            <CardDescription>Send a test to check notifications show up here.</CardDescription>
          </CardHeader>
          {message ? (
            <CardContent>
              <output className="text-sm text-muted-foreground">{message}</output>
            </CardContent>
          ) : null}
          <CardFooter>
            <Button variant="outline" disabled={busy} onClick={() => void onTest()}>
              Send a test
            </Button>
          </CardFooter>
        </Card>
        <QuietHoursCard />
        <NotificationHistoryCard />
      </div>
    </>
  )
}
