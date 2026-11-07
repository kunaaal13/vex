import { createFileRoute, redirect } from "@tanstack/react-router"

/** Invites moved to the People page; old links land there. */
export const Route = createFileRoute("/_authed/settings/invite")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/people" })
  },
})
