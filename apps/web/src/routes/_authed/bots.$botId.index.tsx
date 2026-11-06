import { createFileRoute } from "@tanstack/react-router"

import { ChatPage } from "@/pages/chat"

export const Route = createFileRoute("/_authed/bots/$botId/")({
  component: function ChatRoute() {
    const { user } = Route.useRouteContext()
    const { botId } = Route.useParams()

    return <ChatPage key={botId} user={user} botId={botId} />
  },
})
