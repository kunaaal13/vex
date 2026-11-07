import { createFileRoute } from "@tanstack/react-router"

import { InboxPage } from "@/pages/inbox"

export const Route = createFileRoute("/_authed/inbox")({ component: InboxPage })
