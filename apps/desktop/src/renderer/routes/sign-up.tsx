import { createFileRoute, redirect } from "@tanstack/react-router"

/**
 * Sign-up moved into the hosted sign-in flow, so an old link lands on `/sign-in`, which explains
 * where registration happens now.
 */
export const Route = createFileRoute("/sign-up")({
  beforeLoad: () => {
    throw redirect({ to: "/sign-in", replace: true })
  },
})
