import { sendWorkosInvite } from "@vex/server/auth/workos"
import { Hono } from "hono"
import { z } from "zod"

import { type ApiEnv, validate } from "../context"

const InviteInput = z.object({ email: z.email() })

/** Account-owner and administrator invitations: WorkOS emails them, so there is nothing to copy. */
export const invites = new Hono<ApiEnv>().post(
  "/invites",
  validate("json", InviteInput),
  async (c) => {
    const { email } = c.req.valid("json")
    const sent = await sendWorkosInvite(c.env, c.get("user").id, email)

    if (!sent) return c.text("Forbidden", 403)

    return c.json({ email }, 201)
  },
)
