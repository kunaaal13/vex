import { createFileRoute } from "@tanstack/react-router"

import { SkillsPage } from "@/pages/settings"
import { hubQueries } from "@/shared/api/hub-queries"

export const Route = createFileRoute("/_authed/settings/skills")({
  loader: ({ context }) => context.queryClient.query(hubQueries.skills(context.user.id)),
  component: SkillsPage,
})
