import { createFileRoute } from "@tanstack/react-router"

import { PermissionsPage } from "@/pages/settings"

export const Route = createFileRoute("/_authed/settings/permissions")({
  component: PermissionsPage,
})
