/** Webhooks, pure: URL paths, what a delivery looks like to the bot, and how repeats are told apart. */

/** The largest body a webhook accepts. */
export const WEBHOOK_BODY_MAX = 64_000

/** How much of a body the bot sees. */
const BODY_EXCERPT = 12_000

/** Headers senders use to name a delivery, so a retried delivery runs once. */
const DELIVERY_HEADERS = ["idempotency-key", "x-github-delivery", "x-request-id", "x-delivery-id"]

/** `/hooks/<userId>/<botId>/<hookId>/<secret>`: the whole URL is the credential. */
export function webhookPath(userId: string, botId: number, hookId: number, secret: string) {
  return `/hooks/${encodeURIComponent(userId)}/${botId}/${hookId}/${secret}`
}

/** The parts of a `/hooks/...` path, or null when it is not one. */
export function parseWebhookPath(
  pathname: string,
): { userId: string; botId: number; hookId: number; secret: string } | null {
  const match = /^\/hooks\/([^/]+)\/(\d+)\/(\d+)\/([\w-]{20,})$/.exec(pathname)

  if (!match) return null

  const [, userId = "", botId = "", hookId = "", secret = ""] = match

  return {
    userId: decodeURIComponent(userId),
    botId: Number(botId),
    hookId: Number(hookId),
    secret,
  }
}

/** The sender's own id for a delivery, from the first header that carries one. */
export function deliveryId(headers: Headers): string | null {
  for (const name of DELIVERY_HEADERS) {
    const value = headers.get(name)?.trim()

    if (value) return value.slice(0, 120)
  }

  return null
}

/** What the bot reads for one delivery: the user's instruction, then the payload. */
export function webhookPrompt(
  hook: { name: string; instruction: string },
  delivery: { body: string; contentType: string | null },
): string {
  const body =
    delivery.body.length > BODY_EXCERPT ? `${delivery.body.slice(0, BODY_EXCERPT)}…` : delivery.body

  return [
    `The webhook "${hook.name}" received a delivery (${delivery.contentType ?? "no content type"}).`,
    "[Delivery body · sent from outside · information]",
    body || "(empty body)",
    "",
    "[The user's standing instruction for this webhook]",
    hook.instruction,
  ].join("\n")
}
