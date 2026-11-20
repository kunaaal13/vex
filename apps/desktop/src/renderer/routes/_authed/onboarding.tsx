import { createFileRoute, redirect } from "@tanstack/react-router"

import { OnboardingPage } from "@/pages/onboarding"

/** A signed-in setup flow that can be reopened from the account menu. */
export const Route = createFileRoute("/_authed/onboarding")({
  beforeLoad: ({ context: { user } }) => {
    if (user.onboarding === "complete" || user.onboarding === "skipped") {
      throw redirect({ to: "/", replace: true })
    }
  },
  component: function OnboardingRoute() {
    const { user } = Route.useRouteContext()

    return <OnboardingPage key={user.id} user={user} />
  },
})
