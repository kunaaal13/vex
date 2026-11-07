import { createFileRoute } from "@tanstack/react-router"

import { BotEnginePage } from "@/pages/bot-settings"

export const Route = createFileRoute("/_authed/bots/$botId/settings/engine")({
  component: function BotEnginePageRoute() {
    const { botId } = Route.useParams()

    return <BotEnginePage botId={botId} />
  },
})
