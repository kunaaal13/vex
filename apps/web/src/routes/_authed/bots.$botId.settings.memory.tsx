import { createFileRoute } from "@tanstack/react-router"

import { BotMemoryPage } from "@/pages/bot-settings"
import { botQueries } from "@/shared/api/bot-queries"
import { keepReadError } from "@/shared/api/route-reads"

export const Route = createFileRoute("/_authed/bots/$botId/settings/memory")({
  loader: ({ context, params }) =>
    context.queryClient
      .ensureQueryData(botQueries.memoryFiles(context.user.id, params.botId))
      .catch(keepReadError),
  component: function BotMemoryPageRoute() {
    const { user } = Route.useRouteContext()

    const { botId } = Route.useParams()

    return <BotMemoryPage userId={user.id} botId={botId} />
  },
})
