import { createFileRoute } from "@tanstack/react-router"

import { HomePage } from "@/pages/home"

/** Home, the default screen: ask Vector for a bot, or open one of yours. */
export const Route = createFileRoute("/_authed/")({
  component: function Home() {
    const { user } = Route.useRouteContext()

    return <HomePage user={user} />
  },
})
