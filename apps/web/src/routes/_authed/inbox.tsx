import { createFileRoute } from "@tanstack/react-router"

import { InboxPage, InboxSearch } from "@/pages/inbox"
import { hubQueries } from "@/shared/api/hub-queries"

export const Route = createFileRoute("/_authed/inbox")({
  validateSearch: InboxSearch,
  loader: ({ context }) =>
    Promise.all([
      context.queryClient.query(hubQueries.inbox(context.user.id)),
      context.queryClient.query(hubQueries.commitments(context.user.id)),
    ]),
  component: InboxPage,
})
