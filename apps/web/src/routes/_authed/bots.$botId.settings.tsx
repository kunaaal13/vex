import { createFileRoute } from "@tanstack/react-router"

import { BotSettingsPage } from "@/pages/bot-settings"

export const Route = createFileRoute("/_authed/bots/$botId/settings")({
  component: function BotSettingsRoute() {
    const { user } = Route.useRouteContext()
    const { botId } = Route.useParams()

    return <BotSettingsPage key={botId} userId={user.id} botId={botId} />
  },
})
