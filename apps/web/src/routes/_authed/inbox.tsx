import { createFileRoute } from "@tanstack/react-router"

import { InboxPage, InboxSearch } from "@/pages/inbox"
import { hubQueries } from "@/shared/api/hub-queries"
import { keepReadError } from "@/shared/api/route-reads"

export const Route = createFileRoute("/_authed/inbox")({
  validateSearch: InboxSearch,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.ensureQueryData(hubQueries.inbox(context.user.id)).catch(keepReadError),
      context.queryClient
        .ensureQueryData(hubQueries.commitments(context.user.id))
        .catch(keepReadError),
    ]),
  component: InboxPage,
})
