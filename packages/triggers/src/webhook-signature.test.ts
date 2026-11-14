import { describe, expect, test } from "bun:test"

import { REPLAY_WINDOW_MS, stripeParts, verifyDelivery } from "./webhook-signature"
import type { DeliveryHeaders } from "./webhooks"

const SECRET = "whsec_test-secret"
const NOW = 1_800_000_000_000

const NO_HEADERS: DeliveryHeaders = {
  contentType: "application/json",
  deliveryId: null,
  hubSignature: null,
  kriyaSignature: null,
  kriyaTimestamp: null,
  linearSignature: null,
  stripeSignature: null,
  githubEvent: null,
  kriyaEvent: null,
}

async function hmacHex(secret: string, text: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(text))

  return [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

const body = '{"hello":"kriya"}'

function bytes(): ArrayBuffer {
  const encoded = new TextEncoder().encode(body)
  const out = new ArrayBuffer(encoded.length)

  new Uint8Array(out).set(encoded)

  return out
}

const check = (
  scheme: "hmac" | "linear" | "stripe",
  headers: Partial<DeliveryHeaders>,
  now = NOW,
) =>
  verifyDelivery({
    scheme,
    secret: SECRET,
    body: bytes(),
    headers: { ...NO_HEADERS, ...headers },
    now,
    bodyTimestamp: null,
  })

describe("hmac scheme", () => {
  test("GitHub's header over the body", async () => {
    const hubSignature = `sha256=${await hmacHex(SECRET, body)}`

    expect(await check("hmac", { hubSignature })).toBe("valid")
    expect(await check("hmac", {})).toBe("missing")
    expect(await check("hmac", { hubSignature: "sha256=00" })).toBe("invalid")
    expect(await check("hmac", { kriyaSignature: `sha256=${"0".repeat(64)}` })).toBe("invalid")
  })

  test("with a timestamp, the signature covers timestamp.deliveryId.body and must be fresh", async () => {
    const at = String(NOW / 1000)
    const kriyaSignature = `sha256=${await hmacHex(SECRET, `${at}.d-1.${body}`)}`
    const headers = { kriyaSignature, kriyaTimestamp: at, deliveryId: "d-1" }

    expect(await check("hmac", headers)).toBe("valid")
    expect(await check("hmac", headers, NOW + REPLAY_WINDOW_MS + 1000)).toBe("stale")
    expect(await check("hmac", { ...headers, deliveryId: "d-2" })).toBe("invalid")
    expect(await check("hmac", { ...headers, kriyaTimestamp: "soon" })).toBe("invalid")
  })
})

describe("linear scheme", () => {
  test("hex over the body, with the body's timestamp", async () => {
    const linearSignature = await hmacHex(SECRET, body)
    const run = (bodyTimestamp: number | null) =>
      verifyDelivery({
        scheme: "linear",
        secret: SECRET,
        body: bytes(),
        headers: { ...NO_HEADERS, linearSignature },
        now: NOW,
        bodyTimestamp,
      })

    expect(await run(null)).toBe("valid")
    expect(await run(NOW - 1000)).toBe("valid")
    expect(await run(NOW - REPLAY_WINDOW_MS - 1)).toBe("stale")
    expect(await check("linear", { linearSignature: "f".repeat(64) })).toBe("invalid")
    expect(await check("linear", {})).toBe("missing")
  })
})

describe("stripe scheme", () => {
  test("t and v1 over t.body, inside the window", async () => {
    const t = String(NOW / 1000)
    const v1 = await hmacHex(SECRET, `${t}.${body}`)

    expect(await check("stripe", { stripeSignature: `t=${t},v1=${v1}` })).toBe("valid")
    expect(await check("stripe", { stripeSignature: `t=${t},v1=${"a".repeat(64)},v1=${v1}` })).toBe(
      "valid",
    )
    expect(await check("stripe", { stripeSignature: `t=${t},v1=${v1}` }, NOW + 10 * 60_000)).toBe(
      "stale",
    )
    expect(await check("stripe", { stripeSignature: `v1=${v1}` })).toBe("invalid")
    expect(await check("stripe", {})).toBe("missing")
  })

  test("stripeParts keeps only well-formed v1 values", () => {
    expect(stripeParts(`t=12,v0=abc,v1=${"b".repeat(64)},v1=short`)).toEqual({
      t: "12",
      v1: ["b".repeat(64)],
    })
  })
})
