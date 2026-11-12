import { createFileRoute } from "@tanstack/react-router"

import { MemoryPage } from "@/pages/settings"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"

export const Route = createFileRoute("/_authed/settings/memory")({
  loader: ({ context }) =>
    context.queryClient
      .ensureQueryData(hubQueries.userMemory(context.user.id))
      .catch(keepReadError),
  component: MemoryPage,
})
