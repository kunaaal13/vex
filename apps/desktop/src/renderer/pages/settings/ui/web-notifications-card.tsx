import { errorMessage } from "@vex/core/utils/errors"
import { useEffect, useState } from "react"

import { attentionSoundEnabled, setAttentionSound } from "@/shared/lib/attention-sound"
import {
  disableWebNotifications,
  enableWebNotifications,
  supportsWebNotifications,
  webNotificationSettings,
} from "@/shared/lib/web-notifications"
import { Button } from "@/shared/ui/button"
import { SettingsRow } from "@/shared/ui/settings-panel"
import { Switch } from "@/shared/ui/switch"

type WebSettings = Awaited<ReturnType<typeof webNotificationSettings>>

/** Browser-only opt-ins and install instructions. */
export function WebNotificationsRows({ userId }: { userId: string }) {
  const supported = supportsWebNotifications()
  const installed = matchMedia("(display-mode: standalone)").matches
  const [settings, setSettings] = useState<WebSettings | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [sound, setSound] = useState(attentionSoundEnabled)
  const [soundError, setSoundError] = useState<string | null>(null)

  useEffect(() => {
    if (!supported) return undefined

    let active = true

    void (async () => {
      try {
        const current = await webNotificationSettings(userId)

        if (active) setSettings(current)
      } catch {
        if (active) setMessage("Could not check web notifications. Reload to try again.")
      }
    })()

    return () => {
      active = false
    }
  }, [supported, userId])

  async function togglePush() {
    if (!settings?.publicKey) return

    setBusy(true)
    setMessage(null)

    try {
      if (settings.enabled) await disableWebNotifications()
      else await enableWebNotifications(settings.publicKey, userId)

      setSettings({ ...settings, enabled: !settings.enabled })
    } catch (cause) {
      setMessage(errorMessage(cause, "Could not update notifications."))
    } finally {
      setBusy(false)
    }
  }

  async function toggleSound(enabled: boolean) {
    setSoundError(null)

    try {
      await setAttentionSound(enabled)
      setSound(enabled)
    } catch (cause) {
      setSoundError(errorMessage(cause, "Could not update the sound."))
    }
  }

  const permissionBlocked = supported && Notification.permission === "denied"

  let backgroundDescription = "Notify you when Vex is in the background."

  if (!supported)
    backgroundDescription = "Background notifications are unavailable in this browser."
  else if (permissionBlocked)
    backgroundDescription = "Allow notifications for Vex in your browser settings."
  else if (settings && !settings.publicKey)
    backgroundDescription = "Background notifications are unavailable."

  return (
    <>
      <SettingsRow
        title="Background notifications"
        description={backgroundDescription}
        control={
          settings?.publicKey && !permissionBlocked ? (
            <Button variant="outline" size="sm" disabled={busy} onClick={() => void togglePush()}>
              {settings.enabled ? "Turn off" : "Turn on"}
            </Button>
          ) : null
        }
      >
        {/* Mounted empty so a screen reader hears the result when it arrives. */}
        <output className="block text-md text-muted-foreground not-empty:pt-3">{message}</output>
      </SettingsRow>
      <SettingsRow
        title="Attention sound"
        description="Play a ding in the active app when a bot needs you."
        control={
          <Switch
            aria-label="Attention sound"
            checked={sound}
            onCheckedChange={(value) => void toggleSound(value)}
          />
        }
      >
        <output className="block text-md text-muted-foreground not-empty:pt-3">{soundError}</output>
      </SettingsRow>
      {!installed ? (
        <SettingsRow
          title="Install Vex"
          description="Use Install in your browser menu. On iPhone and iPad, use Share → Add to Home Screen."
        />
      ) : null}
    </>
  )
}
