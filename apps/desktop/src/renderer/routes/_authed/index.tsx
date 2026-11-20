import { createFileRoute, redirect } from "@tanstack/react-router"

import { greetingName } from "@/features/account-name"
import { HomePage } from "@/pages/home"

/** Home, the default screen: ask Vector for a bot, or open one of yours. */
export const Route = createFileRoute("/_authed/")({
  beforeLoad: ({ context: { user } }) => {
    if (user.onboarding === "pending" || (user.onboarding === null && !greetingName(user.name))) {
      throw redirect({ to: "/onboarding", replace: true })
    }
  },
  component: function Home() {
    const { user } = Route.useRouteContext()

    return <HomePage user={user} />
  },
})
