import { createInvite } from "@kriyabot/auth/invites"
import { identify } from "@kriyabot/auth/session"
import { createFileRoute } from "@tanstack/react-router"
import { env } from "cloudflare:workers"
import { z } from "zod"

const CreateInviteInput = z.object({ email: z.email().optional() })

/** Owners and admins mint invite codes. Phase 4 moves this behind an admin page. */
export const Route = createFileRoute("/api/invites")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const user = await identify(request, env)

        if (!user) return new Response("Unauthorized", { status: 401 })

        const input = CreateInviteInput.safeParse(await request.json().catch(() => ({})))

        if (!input.success)
          return Response.json({ error: z.treeifyError(input.error) }, { status: 400 })

        const code = await createInvite(env.DB, {
          createdBy: user.id,
          ...(input.data.email ? { email: input.data.email } : {}),
        })

        if (!code) return new Response("Forbidden", { status: 403 })

        return Response.json({ code }, { status: 201 })
      },
    },
  },
})
