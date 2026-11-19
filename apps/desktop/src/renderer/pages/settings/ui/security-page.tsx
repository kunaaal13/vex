import { lazy, Suspense } from "react"

import { apiOrigin, desktopBridge } from "@/shared/lib/desktop"
import { Button } from "@/shared/ui/button"

import { SettingsHeader } from "./settings-layout"

const SecurityWidget = lazy(() => import("./security-widget"))

/** Account security controls, opened in the browser for the desktop app. */
export function SecurityPage() {
  const desktop = desktopBridge()

  return (
    <>
      <SettingsHeader title="Security" />
      {desktop ? (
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
      ) : (
        <Suspense fallback={<p>Loading security settings…</p>}>
          <SecurityWidget />
        </Suspense>
      )}
    </>
  )
}
