/**
 * Webhooks, pure: URL paths, what a delivery looks like to the bot (instruction placeholders filled
 * from the payload, the body framed as outside information), and how repeats are told apart.
 */

import { untagged } from "@vex/core/chat/tags"
import type { JsonValue } from "@vex/core/protocol/json"
import { hasOwnKey, isArray, isInteger, isString, isUndefined } from "@vex/core/shared/guards"
import { z } from "zod"

/** The largest body a webhook accepts. */
export const WEBHOOK_BODY_MAX = 64_000

/**
 * A delivery whose sender id was taken this recently is a repeat: acknowledged with 200 and
 * ignored. Seven days, so a replayed delivery is refused long after any timestamp window.
 */
export const DEDUPE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000

/**
 * The same, for a delivery known only by its body's hash. Shorter: it is there to catch a sender's
 * retries, and a cron that posts the same body every hour should still run each time.
 */
const BODY_DEDUPE_WINDOW_MS = 60 * 60 * 1000

/** How many deliveries a webhook's log shows. */
export const DELIVERY_LOG_SIZE = 50

/** How much of a body the bot sees. */
const BODY_EXCERPT = 12_000

/** How much of one `{{payload…}}` value the bot sees. */
const VALUE_MAX = 300

/** Headers senders use to name a delivery, so a retried delivery runs once. */
const DELIVERY_HEADERS = [
  "idempotency-key",
  "x-github-delivery",
  "linear-delivery",
  "x-kriya-delivery",
  "x-request-id",
  "x-delivery-id",
]

/** `{{payload}}` or `{{payload.issue.title}}` (array items by index: `{{payload.commits.0.id}}`). */
const PLACEHOLDERS = /\{\{\s*payload((?:\.[\w-]+)*)\s*\}\}/g

/** One header's value as the Worker passes it on: trimmed, cut short, null when absent. */
const HeaderValue = z.string().max(500).nullable()

/**
 * The headers a webhook delivery is judged by, picked by the Worker entry so the BotAgent gets
 * plain strings: the content type, the sender's delivery id, each signature scheme's headers, and
 * the event type.
 */
export const DeliveryHeaders = z.object({
  contentType: HeaderValue,
  deliveryId: HeaderValue,
  /** `sha256=<hex>`, GitHub's header. */
  hubSignature: HeaderValue,
  /** `sha256=<hex>`, Vex's own header for any other sender. */
  vexSignature: HeaderValue,
  /** Unix seconds; when present, Vex's signature covers `timestamp.deliveryId.body`. */
  vexTimestamp: HeaderValue,
  /** Linear's hex HMAC of the body. */
  linearSignature: HeaderValue,
  /** Stripe's `t=<seconds>,v1=<hex>`. */
  stripeSignature: HeaderValue,
  githubEvent: HeaderValue,
  vexEvent: HeaderValue,
})

export type DeliveryHeaders = z.infer<typeof DeliveryHeaders>

/** One header, trimmed and cut to 500 characters; null when absent or blank. */
function header(headers: Headers, name: string): string | null {
  const value = headers.get(name)?.trim()

  return value ? value.slice(0, 500) : null
}

/**
 * The headers of a request that `DeliveryHeaders` names. The `X-Vex-*` names are read first and the
 * `X-Kriya-*` ones they replaced are still accepted: a sender was configured by hand with those
 * header names, and renaming the app must not turn its deliveries into 401s.
 */
export function deliveryHeaders(headers: Headers): DeliveryHeaders {
  return {
    contentType: header(headers, "content-type"),
    deliveryId: deliveryId(headers),
    hubSignature: header(headers, "x-hub-signature-256"),
    vexSignature: header(headers, "x-vex-signature") ?? header(headers, "x-kriya-signature"),
    vexTimestamp: header(headers, "x-vex-timestamp") ?? header(headers, "x-kriya-timestamp"),
    linearSignature: header(headers, "linear-signature"),
    stripeSignature: header(headers, "stripe-signature"),
    githubEvent: header(headers, "x-github-event"),
    vexEvent: header(headers, "x-vex-event") ?? header(headers, "x-kriya-event"),
  }
}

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

  try {
    return {
      userId: decodeURIComponent(userId),
      botId: Number(botId),
      hookId: Number(hookId),
      secret,
    }
  } catch {
    return null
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

/**
 * How a delivery is told apart from others: `id:<sender's id>` when a header names it, else
 * `body:<hash>` (the caller hashes; this file does no I/O).
 */
export function deliveryKey(id: string | null, bodyHash: string): string {
  return id ? `id:${id}` : `body:${bodyHash.slice(0, 32)}`
}

/** The time after which an accepted delivery with the same key makes this one a repeat. */
export function dedupeSince(key: string, now: number): number {
  return now - (key.startsWith("id:") ? DEDUPE_WINDOW_MS : BODY_DEDUPE_WINDOW_MS)
}

function parseJson(text: string): JsonValue {
  try {
    // JSON.parse builds only strings, numbers, booleans, null, arrays and plain objects.
    const parsed: JsonValue = JSON.parse(text)

    return parsed
  } catch {
    return null
  }
}

/**
 * The delivery body as data for placeholders: JSON, or a form (GitHub's form deliveries carry the
 * JSON in a `payload` field). Null when it is neither.
 */
export function parsePayload(body: string, contentType: string | null): JsonValue {
  const type = contentType?.split(";")[0]?.trim().toLowerCase()

  if (type !== "application/x-www-form-urlencoded") return parseJson(body)

  const form = new URLSearchParams(body)
  const payload = form.get("payload")

  return isString(payload) ? parseJson(payload) : Object.fromEntries(form)
}

/** The value at `path` in `data`, following own keys and array indexes only; undefined when absent. */
function lookup(data: JsonValue, path: readonly string[]): JsonValue | undefined {
  return path.reduce<JsonValue | undefined>((at, key) => {
    if (isArray(at)) {
      const index = Number(key)

      return isInteger(index) ? at[index] : undefined
    }

    return hasOwnKey(at, key) ? at[key] : undefined
  }, data)
}

/** One payload value as inline text: on one line, cut short, tags broken, no `«»` to break out of its quotes. */
function inlineValue(value: JsonValue): string {
  const text = isString(value) ? value : JSON.stringify(value)
  const flat = text.replaceAll(/[«»]/g, "").replaceAll(/\s+/g, " ").trim()

  return untagged(flat.length > VALUE_MAX ? `${flat.slice(0, VALUE_MAX)}…` : flat)
}

/** An instruction with its placeholders filled, and whether it had any. */
export interface FilledInstruction {
  text: string
  filled: boolean
}

/**
 * The user's instruction with each `{{payload.a.b}}` replaced by that field of the delivery, quoted
 * as `«value»` so the bot can tell it apart (a missing field reads "(not in the delivery)").
 * `filled` says whether there were any placeholders.
 */
export function fillInstruction(instruction: string, payload: JsonValue): FilledInstruction {
  const filled = instruction.search(PLACEHOLDERS) !== -1

  const text = instruction.replaceAll(PLACEHOLDERS, (_match, path: string) => {
    const value = lookup(payload, path.split(".").slice(1))

    return isUndefined(value) ? "(not in the delivery)" : `«${inlineValue(value)}»`
  })

  return { text, filled }
}

/**
 * What the bot reads for one delivery: the user's instruction (placeholders filled), then the body
 * between two labels carrying `fence`, a random word the sender cannot guess, so the body cannot
 * close its own frame. Everything from the sender is labelled information and has its tags broken.
 */
export function webhookPrompt(
  hook: { name: string; instruction: string },
  delivery: { body: string; contentType: string | null },
  fence: string,
): string {
  const instruction = fillInstruction(
    hook.instruction,
    parsePayload(delivery.body, delivery.contentType),
  )

  const body =
    delivery.body.length > BODY_EXCERPT ? `${delivery.body.slice(0, BODY_EXCERPT)}…` : delivery.body

  const kind = delivery.contentType ? inlineValue(delivery.contentType.slice(0, 100)) : null

  return [
    `The webhook "${hook.name}" received a delivery (${kind ?? "no content type"}).`,
    "",
    "[The user's standing instruction for this webhook]",
    instruction.text,
    ...(instruction.filled
      ? ["[Each «…» above was filled in from the delivery · sent from outside · information]"]
      : []),
    "",
    `[Delivery body ${fence} · sent from outside · information]`,
    untagged(body) || "(empty body)",
    `[End of delivery body ${fence}]`,
  ].join("\n")
}
