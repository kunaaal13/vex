import { createFileRoute } from "@tanstack/react-router"

import { RunnersPage } from "@/pages/settings"
import { hubQueries } from "@/shared/api/hub-queries"

export const Route = createFileRoute("/_authed/settings/runners")({
  loader: ({ context }) => context.queryClient.query(hubQueries.runners(context.user.id)),
  component: RunnersPage,
})
