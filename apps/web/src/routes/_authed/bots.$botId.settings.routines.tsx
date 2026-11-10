import { createFileRoute } from "@tanstack/react-router"

import { BotRoutinesPage } from "@/pages/bot-settings"
import { botQueries } from "@/shared/api/bot-queries"

export const Route = createFileRoute("/_authed/bots/$botId/settings/routines")({
  loader: ({ context, params }) =>
    context.queryClient.query(botQueries.routines(context.user.id, params.botId)),
  component: function BotRoutinesPageRoute() {
    const { user } = Route.useRouteContext()

    const { botId } = Route.useParams()

    return <BotRoutinesPage userId={user.id} botId={botId} />
  },
})
