import { buildPushPayload } from "@block65/webcrypto-web-push"
import type { DeliveryOutcome } from "@vex/core/notify/outbox-policy"
import type { PushNotice } from "@vex/core/notify/push-messages"
import { z } from "zod"

export interface WebPushEnv {
  VEX_ORIGIN: string
  VAPID_PUBLIC_KEY?: string
  VAPID_PRIVATE_KEY?: string
  VAPID_SUBJECT?: string
}

const MAX_SUBSCRIPTIONS = 8
const SEND_TIMEOUT_MS = 5_000
const NEEDS_YOU_URL = "/inbox?filter=needs"

/** Only browser push services can receive requests made with subscription data. */
function isPushEndpoint(endpoint: string): boolean {
  const url = URL.parse(endpoint)

  if (!url || url.protocol !== "https:" || url.username || url.password || url.port || url.hash) {
    return false
  }

  const { hostname, pathname } = url

  if (hostname === "fcm.googleapis.com") {
    return pathname.startsWith("/fcm/send/") || pathname.startsWith("/wp/")
  }

  if (hostname === "updates.push.services.mozilla.com") return pathname.startsWith("/wpush/")

  return hostname.endsWith(".push.apple.com") || hostname.endsWith(".notify.windows.com")
}

const Endpoint = z.string().max(2048).refine(isPushEndpoint)
const PublicKey = z.string().regex(/^B[A-Za-z0-9_-]{86}$/)
const Base64Url32 = z.string().regex(/^[A-Za-z0-9_-]{43}$/)
const AuthKey = z.string().regex(/^[A-Za-z0-9_-]{22}$/)

export const WebPushEndpointInput = z.object({ endpoint: Endpoint })
export type WebPushEndpointInput = z.infer<typeof WebPushEndpointInput>

export const WebPushSubscriptionInput = WebPushEndpointInput.extend({
  keys: z.object({ p256dh: PublicKey, auth: AuthKey }),
})
export type WebPushSubscriptionInput = z.infer<typeof WebPushSubscriptionInput>

export const UnregisterWebPushInput = WebPushEndpointInput.extend({ sessionHash: Base64Url32 })
export type UnregisterWebPushInput = z.infer<typeof UnregisterWebPushInput>

export const RegisterWebPushInput = UnregisterWebPushInput.extend({
  keys: WebPushSubscriptionInput.shape.keys,
})
export type RegisterWebPushInput = z.infer<typeof RegisterWebPushInput>

/** A valid key pair enables subscriptions. The origin is the default VAPID contact. */
export function webPushVapid(env: WebPushEnv) {
  const publicKey = PublicKey.safeParse(env.VAPID_PUBLIC_KEY).data
  const privateKey = Base64Url32.safeParse(env.VAPID_PRIVATE_KEY).data

  if (!publicKey || !privateKey) return null

  const subject = env.VAPID_SUBJECT?.trim() || new URL(env.VEX_ORIGIN).origin

  if (!/^https:\/\/|^mailto:/.test(subject)) return null

  return { publicKey, privateKey, subject }
}

interface WebPushSubscription {
  id: string
  endpoint: string
  p256dh: string
  auth: string
  session_hash: string
}

/** Replacing a session or keys also replaces the id referenced by queued deliveries. */
export function registerWebPush(storage: DurableObjectStorage, input: RegisterWebPushInput): void {
  const { endpoint, keys, sessionHash } = input

  storage.transactionSync(() => {
    storage.sql.exec(
      `INSERT INTO web_push_subscriptions (id, endpoint, p256dh, auth, session_hash, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         id = CASE WHEN p256dh = excluded.p256dh AND auth = excluded.auth
           AND session_hash = excluded.session_hash THEN id ELSE excluded.id END,
         p256dh = excluded.p256dh, auth = excluded.auth,
         session_hash = excluded.session_hash, updated_at = excluded.updated_at`,
      crypto.randomUUID(),
      endpoint,
      keys.p256dh,
      keys.auth,
      sessionHash,
      Date.now(),
    )
    storage.sql.exec(
      `DELETE FROM web_push_subscriptions WHERE id IN (
         SELECT id FROM web_push_subscriptions ORDER BY updated_at DESC, rowid DESC LIMIT -1 OFFSET ?
       )`,
      MAX_SUBSCRIPTIONS,
    )
  })
}

export function unregisterWebPush(
  storage: DurableObjectStorage,
  endpoint: string,
  sessionHash: string,
): void {
  storage.sql.exec(
    "DELETE FROM web_push_subscriptions WHERE endpoint = ? AND session_hash = ?",
    endpoint,
    sessionHash,
  )
}

export function webPushSubscriptionIds(storage: DurableObjectStorage): string[] {
  return storage.sql
    .exec<{ id: string }>("SELECT id FROM web_push_subscriptions")
    .toArray()
    .map(({ id }) => id)
}

function findSubscription(storage: DurableObjectStorage, id: string): WebPushSubscription | null {
  return (
    storage.sql
      .exec<WebPushSubscription & Record<string, SqlStorageValue>>(
        "SELECT id, endpoint, p256dh, auth, session_hash FROM web_push_subscriptions WHERE id = ?",
        id,
      )
      .toArray()[0] ?? null
  )
}

/** Browser services get generic lock-screen copy and a Vex path, with no actions attached. */
export async function sendWebPush(
  storage: DurableObjectStorage,
  env: WebPushEnv,
  id: string,
  notice: PushNotice,
  expiresAt: number,
  sessionCanNotify: (hash: string) => Promise<boolean>,
): Promise<DeliveryOutcome> {
  const vapid = webPushVapid(env)

  if (!vapid) return "gone"

  const subscription = findSubscription(storage, id)

  if (!subscription || !isPushEndpoint(subscription.endpoint)) return "gone"

  const ttl = Math.floor((expiresAt - Date.now()) / 1000)

  if (ttl <= 0) return "suppressed"

  const isTest = notice.kind === "test"
  const url =
    notice.url.startsWith("/") && URL.parse(notice.url, env.VEX_ORIGIN)?.origin === env.VEX_ORIGIN
      ? notice.url
      : NEEDS_YOU_URL
  const payload = await buildPushPayload(
    {
      data: JSON.stringify({
        title: isTest ? "Vex notification test" : "Vex needs you",
        body: isTest ? "Notifications are ready." : "Open Vex to respond.",
        url,
        kind: notice.kind,
        tag: notice.tag,
        eventId: notice.eventId,
      }),
      options: { ttl, urgency: "high" },
    },
    {
      endpoint: subscription.endpoint,
      expirationTime: null,
      keys: { p256dh: subscription.p256dh, auth: subscription.auth },
    },
    vapid,
  )

  // Check after encryption so even a sign-out during preparation suppresses this delivery.
  const active = await sessionCanNotify(subscription.session_hash)

  if (active && !findSubscription(storage, id)) return "gone"

  if (active) {
    const response = await fetch(subscription.endpoint, {
      ...payload,
      redirect: "manual",
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    })

    await response.body?.cancel()

    if (response.status !== 404 && response.status !== 410) {
      return response.ok ? "sent" : "failed"
    }
  }

  storage.sql.exec("DELETE FROM web_push_subscriptions WHERE id = ?", id)

  return "gone"
}
