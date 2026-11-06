import { createFileRoute } from "@tanstack/react-router"

import { SkillsPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/skills")({ component: SkillsPage })
