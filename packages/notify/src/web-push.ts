import { buildPushPayload, type PushSubscription } from "@block65/webcrypto-web-push"

import { NOTICE_TTL, type PushNotice } from "./push-messages"

/** The server's VAPID identity (RFC 8292). Keys are base64url, from `.dev.vars` / Worker secrets. */
export interface Vapid {
  subject: string
  publicKey: string
  privateKey: string
}

/** A browser's push subscription, as `PushSubscription.toJSON()` gives it. */
export interface BrowserSubscription {
  endpoint: string
  p256dh: string
  auth: string
}

/** `gone`: the browser dropped the subscription; delete it. */
export type PushOutcome = "sent" | "gone" | "failed"

/** Encrypts one notice for one browser (RFC 8291) and hands it to the browser's push service. */
export async function sendPush(
  vapid: Vapid,
  subscription: BrowserSubscription,
  notice: PushNotice,
): Promise<PushOutcome> {
  const target: PushSubscription = {
    endpoint: subscription.endpoint,
    expirationTime: null,
    keys: { p256dh: subscription.p256dh, auth: subscription.auth },
  }

  const payload = await buildPushPayload(
    {
      data: JSON.stringify(notice),
      options: {
        ttl: NOTICE_TTL[notice.kind],
        urgency: notice.kind === "update" ? "normal" : "high",
      },
    },
    target,
    vapid,
  )

  const response = await fetch(subscription.endpoint, {
    ...payload,
    signal: AbortSignal.timeout(20_000),
  })

  if (response.status === 404 || response.status === 410) return "gone"

  return response.ok ? "sent" : "failed"
}
