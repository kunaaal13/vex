import { createFileRoute } from "@tanstack/react-router"

import { AdvancedPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/advanced")({ component: AdvancedPage })
