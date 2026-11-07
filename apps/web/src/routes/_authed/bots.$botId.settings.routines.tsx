import { createFileRoute } from "@tanstack/react-router"

import { BotRoutinesPage } from "@/pages/bot-settings"

export const Route = createFileRoute("/_authed/bots/$botId/settings/routines")({
  component: function BotRoutinesPageRoute() {
    const { user } = Route.useRouteContext()
    const { botId } = Route.useParams()

    return <BotRoutinesPage userId={user.id} botId={botId} />
  },
})
