import { expect, test } from "bun:test"

import { Hono } from "hono"

import type { ApiEnv } from "../context"
import { noStore } from "../no-store"
import { attachments } from "./attachments"

const ID = "3f1f5f8e-1f1e-4c1e-9a1e-0e5c2f3a4b5d"
const BYTES = new Uint8Array([137, 80, 78, 71])
const ETAG = '"vex-attachment-1"'

/** R2's answer to a get: the metadata alone when a precondition the caller sent still holds. */
function storedObject(unchanged: boolean) {
  const object = {
    size: BYTES.byteLength,
    httpEtag: ETAG,
    httpMetadata: { contentType: "image/png" },
    customMetadata: { name: "chart.png" },
  }

  return unchanged ? object : { ...object, body: new Blob([BYTES]).stream() }
}

const bucket = {
  get(key: string, options?: { onlyIf?: Headers }) {
    if (!key.endsWith(ID)) return Promise.resolve(null)

    return Promise.resolve(storedObject(options?.onlyIf?.get("If-None-Match") === ETAG))
  },
}

/** The API's own wiring: `noStore` on every route, the user already signed in. */
const app = new Hono<ApiEnv>()
  .use(noStore)
  .use(async (c, next) => {
    c.set("user", { id: "user_1", email: "ada@vex.dev", name: "Ada" })
    await next()
  })
  .get("/v1/bots", (c) => c.json({ bots: [] }))
  .route("/", attachments)

const env = { BLOBS: bucket }

test("an attachment keeps its immutable Cache-Control through the no-store middleware", async () => {
  const res = await app.request(`/attachments/${ID}`, {}, env)

  expect(res.status).toBe(200)
  expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable")
  expect(res.headers.get("etag")).toBe(ETAG)
  expect(Array.from(new Uint8Array(await res.arrayBuffer()))).toEqual(Array.from(BYTES))
})

test("a caller that already holds the bytes gets 304 and no body", async () => {
  const res = await app.request(`/attachments/${ID}`, { headers: { "If-None-Match": ETAG } }, env)

  expect(res.status).toBe(304)
  expect(res.headers.get("cache-control")).toBe("private, max-age=31536000, immutable")
  expect(res.headers.get("etag")).toBe(ETAG)
  expect(await res.text()).toBe("")
})

test("a JSON route without its own Cache-Control still answers private, no-store", async () => {
  const res = await app.request("/v1/bots", {}, env)

  expect(res.headers.get("cache-control")).toBe("private, no-store")
})
