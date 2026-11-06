import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { ChatPage } from "@/pages/chat"

export const Route = createFileRoute("/_authed/bots/$botId")({
  params: {
    parse: (params) => ({ botId: z.coerce.number().int().positive().parse(params.botId) }),
  },
  component: function ChatRoute() {
    const { user } = Route.useRouteContext()
    const { botId } = Route.useParams()

    return <ChatPage key={botId} user={user} botId={botId} />
  },
})
