import { createFileRoute } from "@tanstack/react-router"

import { MemoryPage } from "@/pages/settings"
import { hubQueries } from "@/shared/api/hub-queries"

export const Route = createFileRoute("/_authed/settings/memory")({
  loader: ({ context }) => context.queryClient.query(hubQueries.userMemory(context.user.id)),
  component: MemoryPage,
})
