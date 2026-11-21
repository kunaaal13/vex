import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { RoomPage } from "@/pages/rooms"

/** One room's shared chat; `?edit=true` opens its Edit room dialog. */
export const Route = createFileRoute("/_authed/rooms/$roomId")({
  params: {
    parse: (params) => ({ roomId: z.coerce.number().int().positive().parse(params.roomId) }),
  },
  validateSearch: (search): { edit?: true } => (search["edit"] === true ? { edit: true } : {}),
  component: function RoomRoute() {
    const { user } = Route.useRouteContext()
    const { roomId } = Route.useParams()
    const { edit } = Route.useSearch()
    const navigate = Route.useNavigate()

    return (
      <RoomPage
        key={roomId}
        userId={user.id}
        roomId={roomId}
        editing={edit === true}
        onEditingChange={(open) =>
          void navigate({ search: open ? { edit: true } : {}, replace: true })
        }
      />
    )
  },
})
