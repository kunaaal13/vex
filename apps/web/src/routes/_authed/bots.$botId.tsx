import { createFileRoute, Outlet } from "@tanstack/react-router"
import { z } from "zod"

/** One bot: its chat (index) and its settings page share the parsed `botId`. */
export const Route = createFileRoute("/_authed/bots/$botId")({
  params: {
    parse: (params) => ({ botId: z.coerce.number().int().positive().parse(params.botId) }),
  },
  component: Outlet,
})
