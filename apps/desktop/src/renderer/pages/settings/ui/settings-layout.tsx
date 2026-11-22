import { Link, Outlet, useRouteContext } from "@tanstack/react-router"

import { Button } from "@/shared/ui/button"
import { PageBody } from "@/shared/ui/page-body"

/** Settings frame for the open section. */
export function SettingsLayout() {
  const { user } = useRouteContext({ from: "/_authed" })

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        <PageBody className="pt-6 sm:pt-6 md:pt-16">
          {user.onboarding === "later" ? (
            <Button variant="outline" size="sm" className="mb-5" render={<Link to="/onboarding" />}>
              Continue setup
            </Button>
          ) : null}
          <Outlet />
        </PageBody>
      </main>
    </div>
  )
}
