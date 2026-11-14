import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { SignInPage } from "@/pages/sign-in"

export const Route = createFileRoute("/sign-in")({
  validateSearch: z.object({
    redirect: z.string().startsWith("/").optional(),
    /** The one-time token a Google sign-in in the browser handed back. */
    ott: z.string().optional(),
    /** Why a Google sign-in came back without one. */
    google: z.enum(["no-account", "failed", "unavailable"]).optional(),
  }),
  component: function SignInRoute() {
    const { redirect, ott, google } = Route.useSearch()

    // A new token remounts the page, so it is traded even when sign-in is already open.
    return (
      <SignInPage
        key={ott ?? google ?? ""}
        redirectTo={redirect}
        oneTimeToken={ott}
        googleError={google}
      />
    )
  },
})
