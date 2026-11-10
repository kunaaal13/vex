import { createFileRoute } from "@tanstack/react-router"

import { RoutinesPage } from "@/pages/routines"

export const Route = createFileRoute("/_authed/routines")({
  component: function RoutinesPageRoute() {
    const { user } = Route.useRouteContext()

    return <RoutinesPage userId={user.id} />
  },
})
