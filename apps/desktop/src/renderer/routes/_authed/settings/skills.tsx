import { createFileRoute } from "@tanstack/react-router"

import { SkillsPage } from "@/pages/settings"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"

export const Route = createFileRoute("/_authed/settings/skills")({
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(hubQueries.skills(context.user.id)).catch(keepReadError),
  component: SkillsPage,
})
