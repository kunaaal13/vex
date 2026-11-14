import { createFileRoute } from "@tanstack/react-router"

import { ProjectsPage } from "@/pages/settings"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"

export const Route = createFileRoute("/_authed/settings/projects")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(hubQueries.projects(context.user.id)).catch(keepReadError),
  component: ProjectsPage,
})
