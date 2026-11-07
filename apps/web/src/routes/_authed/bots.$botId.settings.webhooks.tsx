import { createFileRoute } from "@tanstack/react-router"

import { BotWebhooksPage } from "@/pages/bot-settings"

export const Route = createFileRoute("/_authed/bots/$botId/settings/webhooks")({
  component: function BotWebhooksPageRoute() {
    const { user } = Route.useRouteContext()
    const { botId } = Route.useParams()

    return <BotWebhooksPage userId={user.id} botId={botId} />
  },
})
