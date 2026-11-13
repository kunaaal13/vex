import { createFileRoute } from "@tanstack/react-router"

import { BotTemplatePage } from "@/pages/bot-settings"

export const Route = createFileRoute("/_authed/bots/$botId/settings/template")({
  component: function BotTemplatePageRoute() {
    const { botId } = Route.useParams()

    return <BotTemplatePage botId={botId} />
  },
})
