import { afterEach, describe, expect, test } from "bun:test"

import { checkUrls, formatUrlChecks } from "./web-fetch"

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

/** A fetch stub answering by URL; `HEAD` refusals and redirects are part of the table. */
function stubFetch(answer: (url: string, method: string) => Response): void {
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) =>
      answer(input instanceof Request ? input.url : input.toString(), init?.method ?? "GET"),
    { preconnect: realFetch.preconnect },
  )
}

describe("url_check", () => {
  test("statuses, redirects, HEAD refusals and bad input, in order", async () => {
    stubFetch((url, method) => {
      if (url.startsWith("https://cloudflare-dns.com/dns-query?")) {
        return Response.json({ Answer: [{ type: 1, data: "203.0.113.1" }] })
      }

      if (url.includes("moved")) {
        return new Response(null, { status: 302, headers: { Location: "/new" } })
      }

      if (url.includes("nohead") && method === "HEAD") return new Response(null, { status: 405 })

      if (url.includes("gone")) return new Response(null, { status: 404 })

      return new Response("ok", { status: 200 })
    })

    const checks = await checkUrls([
      "https://example.com/moved",
      "https://example.com/nohead",
      "https://example.com/gone",
      "ftp://example.com",
    ])

    expect(formatUrlChecks(checks).split("\n")).toEqual([
      "https://example.com/moved: 200 -> https://example.com/new",
      "https://example.com/nohead: 200",
      "https://example.com/gone: 404",
      "ftp://example.com: failed (only http and https URLs)",
    ])
  })
})
