import { createFileRoute } from "@tanstack/react-router"

import { MemoryPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/memory")({ component: MemoryPage })
