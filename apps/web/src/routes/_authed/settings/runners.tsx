import { createFileRoute } from "@tanstack/react-router"

import { RunnersPage } from "@/pages/settings"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"

export const Route = createFileRoute("/_authed/settings/runners")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(hubQueries.runners(context.user.id)).catch(keepReadError),
  component: RunnersPage,
})
