// @ts-expect-error bun:test is a runtime module; its types are not in the worker tsconfig.
import { describe, expect, it } from "bun:test"

import worker, { clientIpFrom, normalizedEmail } from "./index"
import retired from "./retired"

const WAITLIST_URL = "https://tryvex.cc/api/waitlist"

type SiteRequest = Parameters<typeof worker.fetch>[0]
type SiteEnv = Parameters<typeof worker.fetch>[1]

function typedRequest(
  url: string,
  init: RequestInit<IncomingRequestCfProperties> = {},
): SiteRequest {
  return new Request<unknown, IncomingRequestCfProperties>(url, init)
}

function isSiteEnv(value: unknown): value is SiteEnv {
  return (
    typeof value === "object" &&
    value !== null &&
    "DB" in value &&
    "ASSETS" in value &&
    "WAITLIST_LIMITER" in value
  )
}

function makeEnv(overrides: Record<string, unknown> = {}) {
  const state = { inserted: [] as unknown[][], limitedKeys: [] as string[] }
  const candidate: unknown = {
    DB: {
      prepare: () => ({
        bind: (...args: unknown[]) => ({
          run: async () => {
            state.inserted.push(args)

            return {}
          },
        }),
      }),
    },
    WAITLIST_LIMITER: {
      limit: async ({ key }: { key: string }) => {
        state.limitedKeys.push(key)

        return { success: true }
      },
    },
    ASSETS: {
      fetch: async () => new Response("not found", { status: 404 }),
    },
    ...overrides,
  }

  if (!isSiteEnv(candidate)) throw new Error("invalid test env")

  return { env: candidate, state }
}

function pageEnv(markdown: string) {
  return makeEnv({
    ASSETS: {
      fetch: async (request: Request) => {
        const pathname = new URL(request.url).pathname

        if (pathname.endsWith(".md")) return new Response(markdown)

        return new Response("<html>page</html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        })
      },
    },
  })
}

function retiredGet(url: string, init?: RequestInit<IncomingRequestCfProperties>) {
  return retired.fetch(typedRequest(url, init))
}

function jsonPost(body: string, headers: Record<string, string> = {}): SiteRequest {
  return typedRequest(WAITLIST_URL, {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json", ...headers },
    body,
  })
}

describe("normalizedEmail", () => {
  it("accepts a normal address", () => {
    expect(normalizedEmail("user@example.com")).toBe("user@example.com")
  })

  it("trims and lowercases", () => {
    expect(normalizedEmail("  User@Example.COM  ")).toBe("user@example.com")
  })

  it("rejects missing @, missing domain dot, and non-strings", () => {
    expect(normalizedEmail("userexample.com")).toBe("")
    expect(normalizedEmail("user@example")).toBe("")
    expect(normalizedEmail(42)).toBe("")
    expect(normalizedEmail(undefined)).toBe("")
  })

  it("rejects addresses longer than 254 characters", () => {
    expect(normalizedEmail(`${"a".repeat(250)}@b.co`)).toBe("")
  })
})

describe("clientIpFrom", () => {
  it("prefers the connecting-ip header", () => {
    const req = typedRequest(WAITLIST_URL, { headers: { "cf-connecting-ip": "1.2.3.4" } })

    Object.defineProperty(req, "cf", { value: { clientIp: "9.9.9.9" } })
    expect(clientIpFrom(req)).toBe("1.2.3.4")
  })

  it("falls back to Cloudflare clientIp", () => {
    const req = typedRequest(WAITLIST_URL)

    Object.defineProperty(req, "cf", { value: { clientIp: "9.9.9.9" } })
    expect(clientIpFrom(req)).toBe("9.9.9.9")
  })

  it("returns null when no IP is available", () => {
    expect(clientIpFrom(typedRequest(WAITLIST_URL))).toBeNull()
  })
})

describe("worker.fetch /api/waitlist", () => {
  it("joins a valid signup and inserts one row", async () => {
    const { env, state } = makeEnv()
    const res = await worker.fetch(
      jsonPost(JSON.stringify({ email: "User@Example.com" }), {
        "cf-connecting-ip": "1.2.3.4",
      }),
      env,
    )

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true })
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted[0][0]).toBe("user@example.com")
    expect(state.limitedKeys).toEqual(["1.2.3.4"])
  })

  it("rejects an invalid email without inserting", async () => {
    const { env, state } = makeEnv()
    const res = await worker.fetch(jsonPost(JSON.stringify({ email: "bad" })), env)

    expect(res.status).toBe(400)
    expect(state.inserted).toHaveLength(0)
  })

  it("silently accepts a filled honeypot without inserting", async () => {
    const { env, state } = makeEnv()
    const res = await worker.fetch(
      jsonPost(JSON.stringify({ email: "user@example.com", hp_note: "i am a bot" })),
      env,
    )

    expect(res.status).toBe(200)
    expect(state.inserted).toHaveLength(0)
  })

  it("rejects a cross-origin POST", async () => {
    const { env } = makeEnv()
    const res = await worker.fetch(
      jsonPost(JSON.stringify({ email: "user@example.com" }), {
        origin: "https://evil.example",
      }),
      env,
    )

    expect(res.status).toBe(403)
  })

  it("rejects an oversized declared body", async () => {
    const { env } = makeEnv()
    const req = jsonPost(JSON.stringify({ email: "user@example.com" }), {
      "content-length": "3000",
    })
    const res = await worker.fetch(req, env)

    expect(res.status).toBe(413)
  })

  it("rejects an oversized streamed body even with a small declared length", async () => {
    const { env } = makeEnv()
    const req = jsonPost(`{"email":"${"a".repeat(3000)}@b.co"}`, { "content-length": "1" })
    const res = await worker.fetch(req, env)

    expect(res.status).toBe(413)
  })

  it("returns 429 when the limiter denies the request", async () => {
    const { env } = makeEnv({
      WAITLIST_LIMITER: { limit: async () => ({ success: false }) },
    })
    const res = await worker.fetch(
      jsonPost(JSON.stringify({ email: "user@example.com" }), {
        "cf-connecting-ip": "1.2.3.4",
      }),
      env,
    )

    expect(res.status).toBe(429)
  })
})

describe("worker.fetch markdown pages", () => {
  it("serves /about as markdown when Accept includes text/markdown", async () => {
    const { env } = pageEnv("# About Vex\n")
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/about", { headers: { accept: "text/markdown" } }),
      env,
    )

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8")
    expect(await res.text()).toBe("# About Vex\n")
  })

  it("passes the HTML asset through with vary: Accept for a browser request", async () => {
    const { env } = pageEnv("# Privacy Vex\n")
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/privacy", { headers: { accept: "text/html" } }),
      env,
    )

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8")
    expect(res.headers.get("vary")).toContain("Accept")
    expect(await res.text()).toBe("<html>page</html>")
  })
})

describe("retired worker redirect", () => {
  it("redirects GET on app.tryvex.cc", () => {
    const res = retiredGet("https://app.tryvex.cc/")

    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("https://tryvex.cc/")
  })

  it("does not redirect POST or other hosts", () => {
    expect(retiredGet("https://app.tryvex.cc/", { method: "POST" }).status).toBe(410)
    expect(retiredGet("https://tryvex.cc/").status).toBe(410)
  })
})
