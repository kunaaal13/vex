import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { SignInPage } from "@/pages/sign-in"

export const Route = createFileRoute("/sign-in")({
  validateSearch: z.object({ redirect: z.string().startsWith("/").optional() }),
  component: function SignInRoute() {
    const { redirect } = Route.useSearch()

    return <SignInPage redirectTo={redirect} />
  },
})
