import { createFileRoute } from "@tanstack/react-router"

import { McpServersPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/mcp")({ component: McpServersPage })
