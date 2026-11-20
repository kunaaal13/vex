import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { ProjectPage } from "@/pages/project"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"

/** One project: its chats across the user's bots, and a new chat in it. */
export const Route = createFileRoute("/_authed/projects/$projectId")({
  params: {
    parse: (params) => ({
      projectId: z.coerce.number().int().positive().parse(params.projectId),
    }),
  },
  validateSearch: (search): { tab?: "settings"; github?: "connected" | "failed" } => {
    const github = search["github"]

    if (github === "connected" || github === "failed") return { tab: "settings", github }

    return search["tab"] === "settings" ? { tab: "settings" } : {}
  },
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(hubQueries.projects(context.user.id)).catch(keepReadError),
  component: function ProjectRoute() {
    const { user } = Route.useRouteContext()
    const { projectId } = Route.useParams()

    return <ProjectPage key={projectId} userId={user.id} projectId={projectId} />
  },
})
