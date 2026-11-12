import { createFileRoute } from "@tanstack/react-router"

import { PeoplePage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/people")({
  component: function PeopleRoute() {
    const { user } = Route.useRouteContext()

    return <PeoplePage userId={user.id} />
  },
})
