import { createFileRoute } from "@tanstack/react-router"

import { BotSettingsLayout } from "@/pages/bot-settings"

/** A bot's settings: a section list beside the open section (child routes). */
export const Route = createFileRoute("/_authed/bots/$botId/settings")({
  component: function BotSettingsRoute() {
    const { botId } = Route.useParams()

    return <BotSettingsLayout key={botId} botId={botId} />
  },
})
