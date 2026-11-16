import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { ChatPage } from "@/pages/chat"

/**
 * `?thread=` picks the chat; without it the most recent one opens. `?ask=` puts text in the
 * composer (Vector's "Ask Vector" links), ready to send. `?at=` scrolls to a message (a pin's seq).
 */
const ChatSearch = z.object({
  thread: z.coerce.number().int().positive().optional(),
  ask: z.string().max(2000).optional(),
  at: z.coerce.number().int().positive().optional(),
})

export const Route = createFileRoute("/_authed/bots/$botId/")({
  validateSearch: (search) => ChatSearch.parse(search),
  component: function ChatRoute() {
    const { user } = Route.useRouteContext()
    const { botId } = Route.useParams()
    const { thread, ask, at } = Route.useSearch()

    return <ChatPage key={botId} user={user} botId={botId} threadId={thread} ask={ask} at={at} />
  },
})
