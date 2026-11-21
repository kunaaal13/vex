import { lazy, Suspense } from "react"

import { apiOrigin, desktopBridge } from "@/shared/lib/desktop"
import { Button } from "@/shared/ui/button"
import { ExternalLink } from "@/shared/ui/icons"
import { PageHeader } from "@/shared/ui/page-header"
import { LoadingState } from "@/shared/ui/state-view"

const SecurityWidget = lazy(() => import("./security-widget"))

/** Account security controls, opened in the browser for the desktop app. */
export function SecurityPage() {
  const desktop = desktopBridge()

  return (
    <>
      <PageHeader
        title="Account security"
        description={
          desktop
            ? "Your password, passkeys and sessions. Opens in your browser."
            : "Your password, passkeys and sessions."
        }
      />
      {desktop ? (
        <Button
          render={
            <a
              href={`${apiOrigin()}/settings/security`}
              target="_blank"
              rel="noreferrer"
              aria-label="Open account security"
            />
          }
        >
          Open account security
          <ExternalLink aria-hidden="true" />
        </Button>
      ) : (
        <Suspense fallback={<LoadingState>Loading account security…</LoadingState>}>
          <SecurityWidget />
        </Suspense>
      )}
    </>
  )
}
