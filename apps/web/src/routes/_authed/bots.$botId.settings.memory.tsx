import { createFileRoute } from "@tanstack/react-router"

import { BotMemoryPage } from "@/pages/bot-settings"

export const Route = createFileRoute("/_authed/bots/$botId/settings/memory")({
  component: function BotMemoryPageRoute() {
    const { user } = Route.useRouteContext()
    const { botId } = Route.useParams()

    return <BotMemoryPage userId={user.id} botId={botId} />
  },
})
