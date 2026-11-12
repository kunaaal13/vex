import { createFileRoute } from "@tanstack/react-router"

import { BotProfilePage } from "@/pages/bot-settings"

export const Route = createFileRoute("/_authed/bots/$botId/settings/")({
  component: function BotProfilePageRoute() {
    const { botId } = Route.useParams()

    return <BotProfilePage botId={botId} />
  },
})
