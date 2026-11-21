import { expect, test } from "bun:test"

import { type Fetcher, fetchBounded, type HopCheck } from "./bounded-fetch"

/** A fake network: each URL answers with the response its entry builds. */
function network(routes: Record<string, () => Response>) {
  const asked: { url: string; init: RequestInit }[] = []
  const fetcher: Fetcher = async (url, init) => {
    asked.push({ url, init })

    const route = routes[url]

    return route ? route() : new Response("missing", { status: 404 })
  }

  return { asked, fetcher }
}

const redirect = (location: string) => () =>
  new Response(null, { status: 302, headers: { location } })

const refusePrivate: HopCheck = async (url) => {
  if (new URL(url).hostname.endsWith(".internal")) throw new Error("private")

  return url
}

test("every redirect hop is checked, and a hop into a private host is never requested", async () => {
  const { asked, fetcher } = network({
    "https://a.example/": redirect("https://b.example/"),
    "https://b.example/": redirect("http://metadata.internal/"),
  })

  expect(
    fetchBounded("https://a.example/", {}, { timeoutMs: 1_000, checkHop: refusePrivate, fetcher }),
  ).rejects.toThrow("private")
  await Bun.sleep(0)
  expect(asked.map((call) => call.url)).toEqual(["https://a.example/", "https://b.example/"])
})

test("without a hop check a redirect is handed back, not followed", async () => {
  const { asked, fetcher } = network({ "https://api.example/": redirect("https://evil.example/") })
  const response = await fetchBounded("https://api.example/", {}, { timeoutMs: 1_000, fetcher })

  expect(response.status).toBe(302)
  expect(asked).toHaveLength(1)
  expect(asked[0]?.init.redirect).toBe("manual")
  expect(asked[0]?.init.signal).toBeInstanceOf(AbortSignal)
})

test("a redirect loop stops at the redirect limit", async () => {
  const { fetcher } = network({ "https://loop.example/": redirect("https://loop.example/") })

  expect(
    fetchBounded(
      "https://loop.example/",
      {},
      { timeoutMs: 1_000, checkHop: async (url) => url, maxRedirects: 3, fetcher },
    ),
  ).rejects.toThrow("Too many redirects")
})
