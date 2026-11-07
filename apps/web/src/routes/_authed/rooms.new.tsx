import { createFileRoute } from "@tanstack/react-router"

import { NewRoomPage } from "@/pages/rooms"

export const Route = createFileRoute("/_authed/rooms/new")({ component: NewRoomPage })
