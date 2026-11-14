/**
 * Webhook signatures, pure (Web Crypto only, no I/O): an HMAC-SHA256 made with the webhook's signing
 * secret, in one of three schemes, and a replay window for the schemes that carry a timestamp.
 *
 * - `hmac`: `sha256=<hex>` in `X-Hub-Signature-256` (GitHub) or `X-Kriya-Signature`, over the body;
 *   with an `X-Kriya-Timestamp` header, over `<timestamp>.<delivery id>.<body>` instead.
 * - `linear`: hex in `Linear-Signature`, over the body; the body's `webhookTimestamp` (ms) is the time.
 * - `stripe`: `t=<seconds>,v1=<hex>[,v1=<hex>]` in `Stripe-Signature`, over `<t>.<body>`.
 */

import type { DeliveryHeaders } from "./webhooks"

/** Every signing secret Kriyabot makes starts with this, so it is recognisable when pasted somewhere it should not be. */
export const SIGNING_SECRET_PREFIX = "whsec_"

/** How far a signed timestamp may be from now, either way. */
export const REPLAY_WINDOW_MS = 5 * 60 * 1000

/** How a delivery is signed. */
export type SignatureScheme = "hmac" | "linear" | "stripe"

/** How a delivery's signature checked out; `stale` is a valid signature on an old (or future) timestamp. */
export type SignatureCheck = "valid" | "missing" | "invalid" | "stale"

const HEX_64 = /^[0-9a-f]{64}$/i

function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(hex.length / 2)

  for (let index = 0; index < bytes.length; index++) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }

  return bytes
}

/** `prefix` then `body`, as one buffer. */
function prefixed(prefix: string, body: ArrayBuffer): Uint8Array<ArrayBuffer> {
  const head = new TextEncoder().encode(prefix)
  const out = new Uint8Array(head.length + body.byteLength)

  out.set(head)
  out.set(new Uint8Array(body), head.length)

  return out
}

/** Whether any of `signatures` (hex) is the HMAC-SHA256 of `data` under `secret`; constant time each. */
async function anyMatches(
  secret: string,
  data: Uint8Array<ArrayBuffer> | ArrayBuffer,
  signatures: readonly string[],
): Promise<boolean> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  )

  for (const signature of signatures) {
    if (await crypto.subtle.verify("HMAC", key, hexBytes(signature), data)) return true
  }

  return false
}

/** Whether `atMs` is within the replay window of `now`. */
export function withinWindow(atMs: number, now: number): boolean {
  return Math.abs(now - atMs) <= REPLAY_WINDOW_MS
}

/** Unix seconds from a header, or null when it is not a whole number. */
function seconds(value: string): number | null {
  return /^\d{1,12}$/.test(value) ? Number(value) * 1000 : null
}

async function checkHmac(
  secret: string,
  body: ArrayBuffer,
  headers: DeliveryHeaders,
  now: number,
): Promise<SignatureCheck> {
  const header = headers.hubSignature ?? headers.kriyaSignature

  if (!header) return "missing"

  const hex = /^sha256=([0-9a-f]{64})$/i.exec(header)?.[1]

  if (!hex) return "invalid"

  if (!headers.kriyaTimestamp) return (await anyMatches(secret, body, [hex])) ? "valid" : "invalid"

  const at = seconds(headers.kriyaTimestamp)

  if (at === null) return "invalid"

  const signed = prefixed(`${headers.kriyaTimestamp}.${headers.deliveryId ?? ""}.`, body)

  if (!(await anyMatches(secret, signed, [hex]))) return "invalid"

  return withinWindow(at, now) ? "valid" : "stale"
}

async function checkLinear(
  secret: string,
  body: ArrayBuffer,
  headers: DeliveryHeaders,
  now: number,
  bodyTimestamp: number | null,
): Promise<SignatureCheck> {
  const hex = headers.linearSignature

  if (!hex) return "missing"

  if (!HEX_64.test(hex) || !(await anyMatches(secret, body, [hex]))) return "invalid"

  return bodyTimestamp === null || withinWindow(bodyTimestamp, now) ? "valid" : "stale"
}

/** The `t` and `v1` parts of a `Stripe-Signature` header. */
export function stripeParts(header: string): { t: string | null; v1: string[] } {
  let t: string | null = null
  const v1: string[] = []

  for (const part of header.split(",")) {
    const [name = "", value = ""] = part.trim().split("=", 2)

    if (name === "t") t = value

    if (name === "v1" && HEX_64.test(value)) v1.push(value)
  }

  return { t, v1: v1.slice(0, 5) }
}

async function checkStripe(
  secret: string,
  body: ArrayBuffer,
  headers: DeliveryHeaders,
  now: number,
): Promise<SignatureCheck> {
  if (!headers.stripeSignature) return "missing"

  const { t, v1 } = stripeParts(headers.stripeSignature)
  const at = t === null ? null : seconds(t)

  if (at === null || v1.length === 0) return "invalid"

  if (!(await anyMatches(secret, prefixed(`${t}.`, body), v1))) return "invalid"

  return withinWindow(at, now) ? "valid" : "stale"
}

/**
 * Checks a delivery's signature under `scheme`. `bodyTimestamp` is the time the body itself says it
 * was sent (Linear's `webhookTimestamp`, ms), or null.
 */
export async function verifyDelivery(input: {
  scheme: SignatureScheme
  secret: string
  body: ArrayBuffer
  headers: DeliveryHeaders
  now: number
  bodyTimestamp: number | null
}): Promise<SignatureCheck> {
  const { scheme, secret, body, headers, now } = input

  if (scheme === "linear") return checkLinear(secret, body, headers, now, input.bodyTimestamp)

  if (scheme === "stripe") return checkStripe(secret, body, headers, now)

  return checkHmac(secret, body, headers, now)
}
