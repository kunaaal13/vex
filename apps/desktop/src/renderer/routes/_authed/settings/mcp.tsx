import { createFileRoute } from "@tanstack/react-router"

import { McpServersPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/mcp")({
  validateSearch: (search): { tab?: "connectors" } =>
    search["tab"] === "connectors" ? { tab: "connectors" } : {},
  component: function PluginsRoute() {
    const { tab } = Route.useSearch()

    return <McpServersPage tab={tab ?? "apps"} />
  },
})
