import { createFileRoute } from "@tanstack/react-router"

import { NotificationsPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/notifications")({
  component: NotificationsPage,
})
