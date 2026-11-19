import { createFileRoute } from "@tanstack/react-router"

import { SecurityPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/security")({ component: SecurityPage })
