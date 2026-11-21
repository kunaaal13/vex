import { describe, expect, test } from "bun:test"

import { z } from "zod"

import { checkUrl } from "./page-url"

/** Mocks Cloudflare's DNS JSON API so the default DoH resolver can be tested offline. */
function mockDoh(answers: Record<string, unknown>) {
  const calls: Array<{ url: string; accept: string; signal: AbortSignal | null }> = []
  const original = globalThis.fetch

  globalThis.fetch = (async (input: string | URL | Request, init?: Parameters<typeof fetch>[1]) => {
    const url = input instanceof Request ? input.url : String(input)
    const type = new URL(url).searchParams.get("type") ?? ""

    calls.push({
      url,
      accept: z.object({ accept: z.string() }).parse(init?.headers).accept,
      signal: init?.signal ?? null,
    })

    return new Response(JSON.stringify(answers[type] ?? { Answer: [] }), {
      status: 200,
      headers: { "content-type": "application/dns-json" },
    })
  }) as typeof fetch

  return {
    calls,
    restore() {
      globalThis.fetch = original
    },
  }
}

describe("checkUrl", () => {
  test("rejects a hostname that resolves to a private address", async () => {
    const result = await checkUrl("http://looks-public.example.com/", async () => ["127.0.0.1"])

    expect(result).toEqual({ error: "Private and local addresses cannot be opened." })
  })

  test("rejects a hostname that resolves to a private IPv6 address", async () => {
    const result = await checkUrl("http://looks-public.example.com/", async () => ["::1"])

    expect(result).toEqual({ error: "Private and local addresses cannot be opened." })
  })

  test("allows a hostname that resolves to public addresses", async () => {
    const result = await checkUrl("http://example.com/page", async () => ["93.184.216.34"])

    expect(result).toEqual({ url: "http://example.com/page" })
  })

  test("keeps literal-IP and invalid-URL checks before resolution", async () => {
    expect(await checkUrl("http://127.0.0.1/")).toEqual({
      error: "Private and local addresses cannot be opened.",
    })
    expect(await checkUrl("not a url")).toEqual({
      error: "Not a URL. Give a full http or https address.",
    })
  })

  test("a resolution failure returns a clear error", async () => {
    const result = await checkUrl("http://down.example.com/", async () => {
      throw new Error("offline")
    })

    expect(result).toEqual({ error: "The host could not be resolved." })
  })

  test("no resolved addresses is a resolution failure", async () => {
    expect(await checkUrl("http://empty.example.com/", async () => [])).toEqual({
      error: "The host could not be resolved.",
    })
  })

  test("a public IP literal skips resolution", async () => {
    let called = false

    const result = await checkUrl("http://93.184.216.34/", async () => {
      called = true

      return []
    })

    expect(result).toEqual({ url: "http://93.184.216.34/" })
    expect(called).toBe(false)
  })

  test("default resolver queries DoH A and AAAA and refuses a private answer", async () => {
    const doh = mockDoh({
      A: { Answer: [{ type: 1, data: "93.184.216.34" }] },
      AAAA: { Answer: [{ type: 28, data: "::1" }] },
    })

    try {
      const result = await checkUrl("http://doh-private.example.com/")

      expect(result).toEqual({ error: "Private and local addresses cannot be opened." })

      const types = doh.calls.map((call) => new URL(call.url).searchParams.get("type"))

      expect(types).toContain("A")
      expect(types).toContain("AAAA")
      expect(
        doh.calls.every((call) => call.url.startsWith("https://cloudflare-dns.com/dns-query?")),
      ).toBe(true)
      expect(doh.calls.every((call) => call.accept === "application/dns-json")).toBe(true)
    } finally {
      doh.restore()
    }
  })

  test("default resolver allows a host whose DoH answers are all public", async () => {
    const doh = mockDoh({
      A: {
        Answer: [
          { type: 5, data: "cdn.example.com" },
          { type: 1, data: "93.184.216.34" },
        ],
      },
      AAAA: { Answer: [{ type: 28, data: "2606:2800:220:1:248:1893:25c8:1946" }] },
    })

    try {
      expect(await checkUrl("http://doh-public.example.com/page")).toEqual({
        url: "http://doh-public.example.com/page",
      })
    } finally {
      doh.restore()
    }
  })

  test("default resolver caches DoH answers within the TTL", async () => {
    const doh = mockDoh({
      A: { Answer: [{ type: 1, data: "93.184.216.34" }] },
      AAAA: { Answer: [] },
    })

    try {
      const first = await checkUrl("http://cached-host.example.com/")
      const second = await checkUrl("http://cached-host.example.com/")

      expect(first).toEqual({ url: "http://cached-host.example.com/" })
      expect(second).toEqual(first)
      expect(doh.calls.length).toBe(2)
    } finally {
      doh.restore()
    }
  })

  test("refuses the IETF protocol block, metadata names and multicast as literals", async () => {
    const refused = { error: "Private and local addresses cannot be opened." }

    expect(await checkUrl("http://192.0.0.170/")).toEqual(refused)
    expect(await checkUrl("http://metadata.google.internal/")).toEqual(refused)
    expect(await checkUrl("http://[::ffff:192.168.0.1]/")).toEqual(refused)
    expect(await checkUrl("http://239.255.255.250/")).toEqual(refused)
    expect(await checkUrl("http://198.18.0.1/")).toEqual(refused)
  })

  test("default resolver gives every DoH query a deadline", async () => {
    const doh = mockDoh({ A: { Answer: [{ type: 1, data: "93.184.216.34" }] } })

    try {
      await checkUrl("http://doh-deadline.example.com/")

      expect(doh.calls.length).toBe(2)
      expect(doh.calls.every((call) => call.signal !== null)).toBe(true)
    } finally {
      doh.restore()
    }
  })
})
