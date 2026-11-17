import { createInvite } from "@vex/server/auth/invites"
import { Hono } from "hono"
import { z } from "zod"

import { type ApiEnv, validate } from "../context"

const CreateInviteInput = z.object({ email: z.email().optional() })

/** Account-owner and administrator invite creation. */
export const invites = new Hono<ApiEnv>()
  /** Owners and admins mint invite codes. */
  .post("/invites", validate("json", CreateInviteInput), async (c) => {
    const { email } = c.req.valid("json")

    const invite: Parameters<typeof createInvite>[1] = { createdBy: c.get("user").id }

    if (email) invite.email = email

    const code = await createInvite(c.env.DB, invite)

    if (!code) return c.text("Forbidden", 403)

    return c.json({ code }, 201)
  })
