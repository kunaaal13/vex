import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { SignInPage } from "@/pages/sign-in"

export const Route = createFileRoute("/sign-in")({
  validateSearch: z.object({
    redirect: z.string().startsWith("/").optional(),
    /** The verifier-bound ticket a Google sign-in in the browser handed back. */
    ticket: z.string().optional(),
    handoff: z.string().optional(),
    /** Why a Google sign-in came back without one. */
    google: z.enum(["no-account", "failed", "unavailable"]).optional(),
  }),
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
