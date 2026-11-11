import { createFileRoute } from "@tanstack/react-router"

import { BrowserSitesPage } from "@/pages/settings"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"

export const Route = createFileRoute("/_authed/settings/browser")({
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(hubQueries.browserSites(context.user.id)),
      context.queryClient.ensureQueryData(hubQueries.bots(context.user.id)),
    ]).catch(keepReadError),
  component: BrowserSitesPage,
})
