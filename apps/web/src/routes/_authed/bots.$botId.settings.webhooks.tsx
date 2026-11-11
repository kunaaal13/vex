import { createFileRoute } from "@tanstack/react-router"

import { BotWebhooksPage } from "@/pages/bot-settings"
import { botQueries } from "@/shared/api/bot-queries"
import { keepReadError } from "@/shared/api/route-reads"

export const Route = createFileRoute("/_authed/bots/$botId/settings/webhooks")({
  loader: ({ context, params }) =>
    context.queryClient
      .ensureQueryData(botQueries.webhooks(context.user.id, params.botId))
      .catch(keepReadError),
  component: function BotWebhooksPageRoute() {
    const { user } = Route.useRouteContext()

    const { botId } = Route.useParams()

    return <BotWebhooksPage userId={user.id} botId={botId} />
  },
})
