import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { SignInPage } from "@/pages/sign-in"

export const Route = createFileRoute("/sign-in")({
  validateSearch: z.object({
    redirect: z.string().startsWith("/").optional(),
    /** The verifier-bound ticket a browser sign-in handed back. */
    ticket: z.string().optional(),
    handoff: z.string().optional(),
  }),
  component: function SignInRoute() {
    const { redirect, ticket, handoff } = Route.useSearch()

    // A new ticket remounts the page, so it is redeemed even when sign-in is already open.
    return (
      <SignInPage key={ticket ?? ""} redirectTo={redirect} ticket={ticket} handoffNonce={handoff} />
    )
  },
})
