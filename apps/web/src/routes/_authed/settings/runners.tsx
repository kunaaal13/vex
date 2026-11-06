import { createFileRoute } from "@tanstack/react-router"

import { RunnersPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/runners")({ component: RunnersPage })
