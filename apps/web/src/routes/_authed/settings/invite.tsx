import { createFileRoute } from "@tanstack/react-router"

import { InvitePage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/invite")({ component: InvitePage })
