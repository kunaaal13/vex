import { createFileRoute } from "@tanstack/react-router"

import { BotToolsPage } from "@/pages/bot-settings"

export const Route = createFileRoute("/_authed/bots/$botId/settings/tools")({
  component: function BotToolsPageRoute() {
    const { user } = Route.useRouteContext()

    const { botId } = Route.useParams()

    return <BotToolsPage userId={user.id} botId={botId} />
  },
})
