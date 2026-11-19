import { createFileRoute, redirect } from "@tanstack/react-router"

/** Provider keys are connected on the models screen; old links land on it. */
export const Route = createFileRoute("/_authed/settings/api-keys")({
  beforeLoad: () => {
    throw redirect({ to: "/settings/models", replace: true })
  },
})
