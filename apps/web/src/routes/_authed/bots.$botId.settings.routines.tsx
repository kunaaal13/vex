import { createFileRoute } from "@tanstack/react-router"

import { BotRoutinesPage } from "@/pages/bot-settings"
import { botQueries } from "@/shared/api/bot-queries"
import { keepReadError } from "@/shared/api/route-reads"

export const Route = createFileRoute("/_authed/bots/$botId/settings/routines")({
  loader: ({ context, params }) =>
    context.queryClient
      .ensureQueryData(botQueries.routines(context.user.id, params.botId))
      .catch(keepReadError),
  component: function BotRoutinesPageRoute() {
    const { user } = Route.useRouteContext()

    const { botId } = Route.useParams()

    return <BotRoutinesPage userId={user.id} botId={botId} />
  },
})
