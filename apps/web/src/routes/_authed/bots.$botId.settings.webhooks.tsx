import { createFileRoute } from "@tanstack/react-router"

import { BotWebhooksPage } from "@/pages/bot-settings"
import { botQueries } from "@/shared/api/bot-queries"

export const Route = createFileRoute("/_authed/bots/$botId/settings/webhooks")({
  loader: ({ context, params }) =>
    context.queryClient.query(botQueries.webhooks(context.user.id, params.botId)),
  component: function BotWebhooksPageRoute() {
    const { user } = Route.useRouteContext()

    const { botId } = Route.useParams()

    return <BotWebhooksPage userId={user.id} botId={botId} />
  },
})
