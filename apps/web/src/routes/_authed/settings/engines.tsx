import { createFileRoute } from "@tanstack/react-router"

import { EnginesPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/engines")({ component: EnginesPage })
