import { lazy, Suspense } from "react"

import { apiOrigin, desktopBridge } from "@/shared/lib/desktop"
import { Button } from "@/shared/ui/button"
import { Delayed } from "@/shared/ui/delayed"
import { SettingsCard, SettingsRow, SettingsSection } from "@/shared/ui/settings-panel"

import { SettingsHeader } from "./settings-layout"

const SecurityWidget = lazy(() => import("./security-widget"))

/** Account security controls, opened in the browser for the desktop app. */
export function SecurityPage() {
  const desktop = desktopBridge()

  return (
    <>
      <SettingsHeader title="Security" />
      {desktop ? (
        <SettingsSection title="Account access">
          <SettingsCard>
            <SettingsRow
              title="Sign-in security"
              description="Manage your account security in your browser."
              control={
                <Button
                  render={
                    <a
                      href={`${apiOrigin()}/settings/security`}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Open security settings"
                    />
                  }
                >
                  Open security settings
                </Button>
              }
            />
          </SettingsCard>
        </SettingsSection>
      ) : (
        <Suspense
          fallback={
            <Delayed>
              <p className="text-sm text-muted-foreground">Loading security settings…</p>
            </Delayed>
          }
        >
          <SecurityWidget />
        </Suspense>
      )}
    </>
  )
}
