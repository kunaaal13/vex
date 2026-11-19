import { createFileRoute } from "@tanstack/react-router"

import { ModelsPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/models")({ component: ModelsPage })
