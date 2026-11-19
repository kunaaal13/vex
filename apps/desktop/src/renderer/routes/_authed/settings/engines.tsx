import { createFileRoute, redirect } from "@tanstack/react-router"

/** The models screen absorbed the plans and keys screens; old links land on it. */
export const Route = createFileRoute("/_authed/settings/engines")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/models", replace: true })
  },
})
