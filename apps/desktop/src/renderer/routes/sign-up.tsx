import { createFileRoute, redirect } from "@tanstack/react-router"

/**
 * Sign-up moved into the hosted sign-in flow, so an old link lands on `/sign-in`, which explains
 * where registration happens now.
 */
export const Route = createFileRoute("/sign-up")({
  beforeLoad: ({ search }) => {
    // An invite code or a deep link comes along, so an old link is not silently stripped.
    throw redirect({ to: "/sign-in", search, replace: true })
  },
})
