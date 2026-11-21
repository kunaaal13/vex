import { describe, expect, test } from "bun:test"

import {
  injectSecret,
  onOrigin,
  parseSecretFetch,
  parseSecretRequest,
  REDACTED,
  redactSecret,
  secretOrigin,
} from "@vex/core/tools/secrets"
import type { SecretPlacement } from "@vex/core/vault/schema"

import { secretFetch } from "./secret-fetch"

const VALUE = "sk-live+abc/123=xyz"
const BEARER: SecretPlacement = {
  kind: "header",
  name: "Authorization",
  template: "Bearer {value}",
}
const QUERY: SecretPlacement = { kind: "query", param: "appid" }

describe("secret origins", () => {
  test("a bound origin is https and nothing else", () => {
    expect(secretOrigin("https://API.Example.com")).toBe("https://api.example.com")
    expect(secretOrigin("https://api.example.com:443/")).toBe("https://api.example.com")
    expect(secretOrigin("https://api.example.com:8443")).toBe("https://api.example.com:8443")
    expect(secretOrigin("http://api.example.com")).toBeNull()
    expect(secretOrigin("https://api.example.com/v1")).toBeNull()
    expect(secretOrigin("https://user:pw@api.example.com")).toBeNull()
    expect(secretOrigin("https://api.example.com?x=1")).toBeNull()
    expect(secretOrigin("api.example.com")).toBeNull()
  })

  test("a URL matches only the exact origin", () => {
    const origin = "https://api.example.com"

    expect(onOrigin("https://api.example.com/v1/weather?q=x", origin)).toBe(true)
    expect(onOrigin("https://API.example.com:443/v1", origin)).toBe(true)
    expect(onOrigin("http://api.example.com/v1", origin)).toBe(false)
    expect(onOrigin("https://evil.api.example.com/v1", origin)).toBe(false)
    expect(onOrigin("https://api.example.com.evil.com/v1", origin)).toBe(false)
    expect(onOrigin("https://api.example.com:8443/v1", origin)).toBe(false)
    expect(onOrigin("https://api.example.com@evil.com/", origin)).toBe(false)
    expect(onOrigin("https://x:y@api.example.com/", origin)).toBe(false)
    expect(onOrigin("not a url", origin)).toBe(false)
  })
})

describe("injecting a secret", () => {
  test("a header from its template replaces the caller's own, in any case", () => {
    const sent = injectSecret(
      { url: "https://api.example.com/v1", headers: { authorization: "mine", Accept: "*/*" } },
      BEARER,
      VALUE,
    )

    expect(sent.headers).toEqual({ Accept: "*/*", Authorization: `Bearer ${VALUE}` })
    expect(sent.url).toBe("https://api.example.com/v1")
  })

  test("a value with $ patterns is put in literally", () => {
    const sent = injectSecret({ url: "https://a.example", headers: {} }, BEARER, "ab$&$'cdefgh")

    expect(sent.headers.Authorization).toBe("Bearer ab$&$'cdefgh")
  })

  test("a query parameter replaces one of the same name", () => {
    const sent = injectSecret(
      { url: "https://api.example.com/w?q=Pune&appid=guess", headers: {} },
      QUERY,
      VALUE,
    )

    const url = new URL(sent.url)

    expect(url.searchParams.get("appid")).toBe(VALUE)
    expect(url.searchParams.getAll("appid")).toHaveLength(1)
    expect(url.searchParams.get("q")).toBe("Pune")
  })
})

describe("redacting a secret", () => {
  test("raw, URL-encoded, JSON-escaped and base64 forms are hidden", () => {
    const base64 = btoa(VALUE)

    const text = [
      `raw ${VALUE}`,
      `url ${encodeURIComponent(VALUE)}`,
      `form ${new URLSearchParams({ k: VALUE }).toString()}`,
      `json ${JSON.stringify({ key: VALUE })}`,
      `b64 ${base64}`,
      `b64url ${base64.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")}`,
      `header ${btoa(`Bearer ${VALUE}`)}`,
    ].join("\n")

    const clean = redactSecret(text, VALUE, BEARER)

    expect(clean).not.toContain(VALUE)
    expect(clean).not.toContain(encodeURIComponent(VALUE))
    expect(clean).not.toContain(base64.replaceAll("=", ""))
    expect(clean.split(REDACTED)).toHaveLength(8)
  })

  test("text without the secret is unchanged", () => {
    expect(redactSecret("all clear", VALUE, QUERY)).toBe("all clear")
  })

  test("a value inside the marker is removed instead of written back", () => {
    const value = "hidden"
    const encoded = btoa(value)

    expect(redactSecret(`key=${value}`, value, QUERY)).toBe("key=")
    expect(
      redactSecret(`b64=${encoded.slice(0, 3)}${value}${encoded.slice(3)}`, value, QUERY),
    ).toBe("b64=")
  })

  test("a value hidden inside the marker itself is removed, not written back", () => {
    // "secret hidden" sits inside the [secret hidden] marker. Its base64 form is long enough to
    // select that marker, so the guard must drop it, not reintroduce the secret.
    const value = "secret hidden"

    expect(redactSecret(`b64=${btoa(value)}`, value, QUERY)).toBe("b64=")
  })
})

describe("request_secret arguments", () => {
  test("a header request with its template", () => {
    expect(
      parseSecretRequest({
        name: "github",
        origin: "https://api.github.com/",
        header: "Authorization",
        template: "Bearer {value}",
        purpose: "Read your issues",
      }),
    ).toEqual({
      request: {
        name: "github",
        origin: "https://api.github.com",
        placement: BEARER,
        purpose: "Read your issues",
      },
      replace: false,
    })
  })

  test("refuses no placement, two placements, a bad template and plain http", () => {
    const base = { name: "w", origin: "https://api.example.com", purpose: "Weather" }

    expect(parseSecretRequest(base)).toHaveProperty("error")
    expect(parseSecretRequest({ ...base, header: "X-Key", query: "key" })).toHaveProperty("error")
    expect(parseSecretRequest({ ...base, header: "X-Key", template: "Bearer" })).toHaveProperty(
      "error",
    )
    expect(
      parseSecretRequest({ ...base, origin: "http://api.example.com", query: "key" }),
    ).toHaveProperty("error")
  })
})

describe("secret_fetch", () => {
  const secret = {
    name: "weather",
    origin: "https://api.example.com",
    placement: QUERY,
    value: VALUE,
  }

  test("parses its arguments, defaulting to GET without a body", () => {
    expect(
      parseSecretFetch({ secret: "weather", url: "https://api.example.com/", body: "x" }),
    ).toEqual({
      secret: "weather",
      url: "https://api.example.com/",
      method: "GET",
      headers: {},
      body: null,
    })
    expect(parseSecretFetch({ secret: "w", url: "u", method: "TRACE" })).toHaveProperty("error")
  })

  test("sends nothing to another origin", async () => {
    let sent = false

    const outcome = await secretFetch(
      { secret: "weather", url: "https://evil.example/", method: "GET", headers: {}, body: null },
      secret,
      {
        fetcher: async () => {
          sent = true

          return new Response("")
        },
      },
    )

    expect(sent).toBe(false)
    expect(outcome.ok).toBe(false)
  })

  test("Stop before dispatch sends no credentialed request", async () => {
    const stop = new AbortController()
    let sends = 0

    stop.abort()

    const outcome = await secretFetch(
      {
        secret: "weather",
        url: "https://api.example.com/",
        method: "GET",
        headers: {},
        body: null,
      },
      secret,
      {
        signal: stop.signal,
        fetcher: async () => {
          sends++

          return new Response("")
        },
      },
    )

    expect(sends).toBe(0)
    expect(outcome).toEqual({ ok: false, output: "This turn stopped before the request was sent." })
  })

  test("Stop after dispatch aborts the response and never repeats the request", async () => {
    const stop = new AbortController()
    const reading = Promise.withResolvers<void>()
    let sends = 0

    const request = secretFetch(
      {
        secret: "weather",
        url: "https://api.example.com/",
        method: "GET",
        headers: {},
        body: null,
      },
      secret,
      {
        signal: stop.signal,
        fetcher: async (_, init) => {
          sends++

          return new Response(
            new ReadableStream(
              {
                start(controller) {
                  init.signal?.addEventListener("abort", () => controller.error(new Error(VALUE)))
                },
                pull() {
                  reading.resolve()
                },
              },
              { highWaterMark: 0 },
            ),
          )
        },
      },
    )

    await reading.promise
    stop.abort()
    const result = await request

    expect(sends).toBe(1)
    expect(result.ok).toBe(false)
    expect(result.output).toContain("outcome could not be confirmed")
    expect(result.output).not.toContain(VALUE)
  })

  test("adds the secret, does not follow redirects, and hides it in the answer", async () => {
    const urls: string[] = []

    const fetcher = async (url: string, init: RequestInit) => {
      urls.push(url)

      expect(init.redirect).toBe("manual")

      return url.includes("moved")
        ? new Response(null, {
            status: 302,
            headers: { location: `https://other.example/?appid=${encodeURIComponent(VALUE)}` },
          })
        : Response.json({ echo: VALUE, ok: true })
    }

    const call = {
      secret: "weather",
      url: "https://api.example.com/w",
      method: "GET",
      headers: {},
      body: null,
    } as const

    const answer = await secretFetch(call, secret, { fetcher })

    expect(new URL(urls[0] ?? "").searchParams.get("appid")).toBe(VALUE)
    expect(answer.ok).toBe(true)
    expect(answer.output).not.toContain(VALUE)
    expect(answer.output).toContain(REDACTED)

    const moved = await secretFetch({ ...call, url: "https://api.example.com/moved" }, secret, {
      fetcher,
    })

    expect(urls).toHaveLength(2)
    expect(moved.ok).toBe(false)
    expect(moved.output).not.toContain(encodeURIComponent(VALUE))
    expect(moved.output).toContain("Not followed")
  })

  test("an answer larger than the read limit is not buffered", async () => {
    let cancelled = false
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(64 * 1024))
      },
      cancel() {
        cancelled = true
      },
    })
    const answer = await secretFetch(
      {
        secret: "weather",
        url: "https://api.example.com/big",
        method: "GET",
        headers: {},
        body: null,
      },
      secret,
      {
        fetcher: async () => new Response(endless, { headers: { "content-type": "text/plain" } }),
      },
    )

    expect(answer.output).toContain("larger than 2 MB")
    expect(cancelled).toBe(true)
  })
})
