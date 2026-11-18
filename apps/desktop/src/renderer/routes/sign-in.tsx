import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { SignInPage } from "@/pages/sign-in"
import { desktopBridge } from "@/shared/lib/desktop"

export const Route = createFileRoute("/sign-in")({
  validateSearch: z.object({
    redirect: z.string().startsWith("/").optional(),
    /** The verifier-bound ticket a Google sign-in in the browser handed back. */
    ticket: z.string().optional(),
    handoff: z.string().optional(),
    /** Why a Google sign-in came back without one. */
    google: z.enum(["no-account", "failed", "unavailable"]).optional(),
  }),
  beforeLoad: () => {
    // The app's window signs in here; a browser signs in on the deployment's own page, which is a
    // document rather than a route, so this leaves the page instead of routing within it.
    if (!desktopBridge()) window.location.replace("/beta")
  },
  component: function SignInRoute() {
    const { redirect, ticket, handoff, google } = Route.useSearch()

    // A new ticket remounts the page, so it is redeemed even when sign-in is already open.
    return (
      <SignInPage
        key={ticket ?? google ?? ""}
        redirectTo={redirect}
        ticket={ticket}
        handoffNonce={handoff}
        googleError={google}
      />
    )
  },
})
