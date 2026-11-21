import { afterEach, expect, test } from "bun:test"

import { Hono } from "hono"

import type { ApiEnv } from "../context"
import { noStore } from "../no-store"
import { icons } from "./icons"

const realFetch = globalThis.fetch
const realCaches = Object.getOwnPropertyDescriptor(globalThis, "caches")

afterEach(() => {
  globalThis.fetch = realFetch

  if (realCaches) Object.defineProperty(globalThis, "caches", realCaches)
})

/** The Workers cache, in memory: enough for one named cache keyed by URL. */
function memoryCaches() {
  const stored = new Map<string, Response>()
  const cache = {
    match: async (key: Request) => stored.get(key.url)?.clone(),
    put: async (key: Request, response: Response) => {
      stored.set(key.url, response.clone())
    },
  }

  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { open: async () => cache },
  })

  return stored
}

/** Counts favicon source requests, answering each with `answer`. */
function sources(answer: () => Response) {
  const asked: string[] = []

  globalThis.fetch = Object.assign(
    async (input: string | URL | Request) => {
      asked.push(new Request(input).url)

      return answer()
    },
    { preconnect: realFetch.preconnect },
  )

  return asked
}

const app = new Hono<ApiEnv>().use(noStore).route("/", icons)

test("an icon reaches the browser with a private cache lifetime, not no-store", async () => {
  memoryCaches()
  sources(
    () => new Response(new Uint8Array([1, 2, 3]), { headers: { "Content-Type": "image/png" } }),
  )

  const response = await app.request("/site-favicon?domain=example.com")

  expect(response.status).toBe(200)
  expect(response.headers.get("Cache-Control")).toBe("private, max-age=86400")
})

test("a site with no icon is not asked again while the answer is cached", async () => {
  memoryCaches()
  const asked = sources(() => new Response("missing", { status: 404 }))

  const first = await app.request("/site-favicon?domain=example.com")
  const count = asked.length
  const second = await app.request("/site-favicon?domain=example.com")

  expect(first.status).toBe(404)
  expect(second.status).toBe(404)
  expect(count).toBeGreaterThan(0)
  expect(asked).toHaveLength(count)
  expect(second.headers.get("Cache-Control")).toBe("private, max-age=86400")
})
