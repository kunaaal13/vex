import { createFileRoute } from "@tanstack/react-router"
import { PluginSlug } from "@vex/core/plugins/schema"
import { z } from "zod"

import { McpServersPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/mcp")({
  validateSearch: z.object({
    tab: z.literal("connectors").optional().catch(undefined),
    toolkit: PluginSlug.optional().catch(undefined),
  }),
  component: function PluginsRoute() {
    const { tab, toolkit } = Route.useSearch()

    return <McpServersPage key={toolkit ?? ""} tab={tab ?? "apps"} initialSearch={toolkit ?? ""} />
  },
})
