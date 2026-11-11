import { errorMessage } from "@kriyabot/shared/errors"
import { BellOff, BellRing, Loader2 } from "lucide-react"
import { useEffect, useState } from "react"

import { useHubActions } from "@/shared/api/hub"
import { SW_URL } from "@/shared/lib/install-app"
import { Badge } from "@/shared/ui/badge"
import { Button } from "@/shared/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/shared/ui/card"

import { NotificationHistoryCard } from "./notification-history-card"
import { QuietHoursCard } from "./quiet-hours-card"
import { SettingsHeader } from "./settings-layout"

type Status =
  | { kind: "checking" }
  | { kind: "unsupported" }
  | { kind: "blocked" }
  | { kind: "off" }
  | { kind: "on"; endpoint: string }

/** The card's description for states that need explaining; others use the default line. */
const STATUS_TEXT: Partial<Record<Status["kind"], string>> = {
  unsupported: "This browser cannot receive push notifications.",
  blocked:
    "Notifications are blocked for this site. Allow them in the browser's site settings, then reload.",
}

/** The badge for states other than off. */
const STATUS_BADGE: Partial<Record<Status["kind"], string>> = { on: "On", checking: "…" }

/** VAPID public keys travel as base64url; `PushManager.subscribe` wants the raw bytes. */
function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const base64 = base64url.replaceAll("-", "+").replaceAll("_", "/")
  const binary = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="))
  const bytes = new Uint8Array(binary.length)

  for (let index = 0; index < binary.length; index++) bytes[index] = binary.codePointAt(index) ?? 0

  return bytes
}

const pushSupported = () =>
  typeof window !== "undefined" &&
  "serviceWorker" in navigator &&
  "PushManager" in window &&
  "Notification" in window

async function currentSubscription(): Promise<PushSubscription | null> {
  const registration = await navigator.serviceWorker.getRegistration(SW_URL)

  return (await registration?.pushManager.getSubscription()) ?? null
}

/** Web Push for this browser: bots tell you when they need an OK and nobody has the chat open. */
export function NotificationsPage() {
  const { actions } = useHubActions()

  // Signed-in pages render only in the browser, so the first state can read the browser directly.
  const [status, setStatus] = useState<Status>(() => {
    if (!pushSupported()) return { kind: "unsupported" }

    return Notification.permission === "denied" ? { kind: "blocked" } : { kind: "checking" }
  })

  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)

  const checking = status.kind === "checking"

  useEffect(() => {
    if (!checking) return

    void currentSubscription().then((subscription) =>
      setStatus(subscription ? { kind: "on", endpoint: subscription.endpoint } : { kind: "off" }),
    )
  }, [checking])

  async function onEnable() {
    setBusy(true)
    setMessage(null)

    try {
      if ((await Notification.requestPermission()) !== "granted") {
        setStatus({ kind: "blocked" })

        return
      }

      const registration = await navigator.serviceWorker.register(SW_URL)

      await navigator.serviceWorker.ready

      const subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(await actions.pushPublicKey()),
      })

      const json = subscription.toJSON()

      await actions.subscribePush({
        endpoint: subscription.endpoint,
        p256dh: json.keys?.p256dh ?? "",
        auth: json.keys?.auth ?? "",
      })
      setStatus({ kind: "on", endpoint: subscription.endpoint })
    } catch (cause) {
      const reason = errorMessage(cause, "")

      setMessage(
        /push service/i.test(reason)
          ? "This browser has no push service. Some Chromium-based browsers (Ardia, Brave without Google push) ship without one. Use Chrome, Edge, Firefox or Safari for notifications."
          : reason || "Could not turn notifications on",
      )
    } finally {
      setBusy(false)
    }
  }

  async function onDisable() {
    setBusy(true)
    setMessage(null)

    try {
      const subscription = await currentSubscription()

      if (subscription) {
        await actions.unsubscribePush(subscription.endpoint)
        await subscription.unsubscribe()
      }

      setStatus({ kind: "off" })
    } finally {
      setBusy(false)
    }
  }

  async function onTest() {
    setBusy(true)

    try {
      const { sent, total } = await actions.testPush()

      setMessage(
        total === 0
          ? "No browser is subscribed."
          : `Sent to ${sent} of ${total} browser${total === 1 ? "" : "s"}.`,
      )
    } catch (cause) {
      setMessage(errorMessage(cause, "Could not send"))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <SettingsHeader
        title="Notifications"
        description="Get a notification when a bot is waiting for your OK and its chat is not open, and a reminder if it is still waiting 4 hours later."
      />
      <div className="grid gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-3 text-base">
              {status.kind === "on" ? (
                <BellRing className="size-5" aria-hidden="true" />
              ) : (
                <BellOff className="size-5 text-muted-foreground" aria-hidden="true" />
              )}
              This browser
            </CardTitle>
            <CardDescription>
              {STATUS_TEXT[status.kind] ?? "Each browser you use signs up on its own."}
            </CardDescription>
            <CardAction>
              <Badge variant={status.kind === "on" ? "secondary" : "outline"}>
                {STATUS_BADGE[status.kind] ?? "Off"}
              </Badge>
            </CardAction>
          </CardHeader>
          {message ? (
            <CardContent>
              <output className="text-sm text-muted-foreground">{message}</output>
            </CardContent>
          ) : null}
          {status.kind === "on" || status.kind === "off" ? (
            <CardFooter className="gap-2">
              {status.kind === "off" ? (
                <Button disabled={busy} onClick={() => void onEnable()}>
                  {busy ? <Loader2 className="animate-spin" aria-hidden="true" /> : null}
                  Turn on notifications
                </Button>
              ) : (
                <>
                  <Button variant="outline" disabled={busy} onClick={() => void onTest()}>
                    Send a test
                  </Button>
                  <Button variant="ghost" disabled={busy} onClick={() => void onDisable()}>
                    Turn off
                  </Button>
                </>
              )}
            </CardFooter>
          ) : null}
        </Card>
        <QuietHoursCard />
        <NotificationHistoryCard />
      </div>
    </>
  )
}
