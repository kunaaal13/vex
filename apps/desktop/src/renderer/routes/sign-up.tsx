import { createFileRoute } from "@tanstack/react-router"
import { z } from "zod"

import { SignUpPage } from "@/pages/sign-up"

export const Route = createFileRoute("/sign-up")({
  validateSearch: z.object({ invite: z.string().optional() }),
  component: function SignUpRoute() {
    const { invite } = Route.useSearch()

    return <SignUpPage invite={invite} />
  },
})
