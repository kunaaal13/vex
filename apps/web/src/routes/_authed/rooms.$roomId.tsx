import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { RoomPage } from "@/pages/rooms"

/** One room's shared chat. */
export const Route = createFileRoute("/_authed/rooms/$roomId")({
  params: {
    parse: (params) => ({ roomId: z.coerce.number().int().positive().parse(params.roomId) }),
  },
  component: function RoomRoute() {
    const { user } = Route.useRouteContext()

    const { roomId } = Route.useParams()

    return <RoomPage key={roomId} userId={user.id} roomId={roomId} />
  },
})
