import {
  WebPushEndpointInput,
  WebPushSubscriptionInput,
  webPushVapid,
} from "@vex/server/notify/web-push"
import { Hono } from "hono"
import { HTTPException } from "hono/http-exception"

import { type ApiEnv, userHub, validate } from "../context"

/** An install's browser subscription bound to the session that enabled it. */
export const webPush = new Hono<ApiEnv>()
  .get("/web-push", (c) => c.json({ publicKey: webPushVapid(c.env)?.publicKey ?? null }))
  .post("/web-push", validate("json", WebPushSubscriptionInput), async (c) => {
    if (!webPushVapid(c.env)) {
      throw new HTTPException(503, { message: "Web notifications are unavailable." })
    }

    const hub = await userHub(c.env, c.get("user"))

    await hub.subscribeWebPush({ ...c.req.valid("json"), sessionHash: c.get("sessionTokenHash") })

    return c.body(null, 204)
  })
  .delete("/web-push", validate("json", WebPushEndpointInput), async (c) => {
    const hub = await userHub(c.env, c.get("user"))

    await hub.unsubscribeWebPush({ ...c.req.valid("json"), sessionHash: c.get("sessionTokenHash") })

    return c.body(null, 204)
  })
