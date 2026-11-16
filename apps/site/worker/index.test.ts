// @ts-expect-error bun:sqlite is a runtime module; its types are not in the worker tsconfig.
import { Database } from "bun:sqlite"
// @ts-expect-error bun:test is a runtime module; its types are not in the worker tsconfig.
import { describe, expect, it, spyOn } from "bun:test"

import worker, { clientIpFrom, normalizedEmail } from "./index"
import retired from "./retired"

const WAITLIST_URL = "https://tryvex.cc/api/waitlist"
const INSERT_SQL =
  "INSERT OR IGNORE INTO waitlist (email, created_at, ip_address) VALUES (?1, ?2, ?3)"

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
  const state = { inserted: [] as { sql: string; args: unknown[] }[], limitedKeys: [] as string[] }
  const candidate: unknown = {
    DB: {
      prepare: (sql: string) => ({
        bind: (...args: unknown[]) => ({
          run: async () => {
            state.inserted.push({ sql, args })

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

function pageEnv(pages: Record<string, string>) {
  const requested: string[] = []
  const { env, state } = makeEnv({
    ASSETS: {
      fetch: async (request: Request) => {
        const pathname = new URL(request.url).pathname
        const markdown = pages[pathname]

        requested.push(pathname)

        if (markdown !== undefined) return new Response(markdown)

        return new Response("<html>page</html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        })
      },
    },
  })

  return { env, state, requested }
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

function waitlistDb() {
  const db = new Database(":memory:")

  db.run(
    "CREATE TABLE waitlist (email TEXT PRIMARY KEY, created_at INTEGER NOT NULL, ip_address TEXT)",
  )

  const statement = db.prepare(INSERT_SQL)

  return { db, statement }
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

  it("rejects malformed domain labels", () => {
    expect(normalizedEmail("a@b..com")).toBe("")
    expect(normalizedEmail("a@-example.com")).toBe("")
    expect(normalizedEmail("a@example-.com")).toBe("")
  })

  it("keeps plus tags and multi-label domains", () => {
    expect(normalizedEmail("user+tag@sub.example.com")).toBe("user+tag@sub.example.com")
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
    expect(state.inserted[0].sql).toBe(INSERT_SQL)
    expect(state.inserted[0].args[0]).toBe("user@example.com")
    expect(typeof state.inserted[0].args[1]).toBe("number")
    expect(state.inserted[0].args[2]).toBe("1.2.3.4")
    expect(state.limitedKeys).toEqual(["1.2.3.4"])
  })

  it("rejects an invalid email without inserting", async () => {
    const { env, state } = makeEnv()
    const res = await worker.fetch(jsonPost(JSON.stringify({ email: "bad" })), env)

    expect(res.status).toBe(400)
    expect(state.inserted).toHaveLength(0)
  })

  it("rejects malformed domain labels without inserting", async () => {
    for (const email of ["a@b..com", "a@-example.com", "a@example-.com"]) {
      const { env, state } = makeEnv()
      const res = await worker.fetch(jsonPost(JSON.stringify({ email })), env)

      expect(res.status).toBe(400)
      expect(state.inserted).toHaveLength(0)
    }
  })

  it("rejects an invalid email from a form with an HTML error page", async () => {
    const { env, state } = makeEnv()
    const req = typedRequest(WAITLIST_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "email=not-an-email",
    })
    const res = await worker.fetch(req, env)
    const body = await res.text()

    expect(res.status).toBe(400)
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8")
    expect(body).toContain("Enter a valid email address.")
    expect(state.inserted).toHaveLength(0)
  })

  it("accepts a valid email from a form and inserts it", async () => {
    const { env, state } = makeEnv()
    const req = typedRequest(WAITLIST_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: "email=User%40Example.com",
    })
    const res = await worker.fetch(req, env)

    expect(res.status).toBe(200)
    expect(state.inserted).toHaveLength(1)
    expect(state.inserted[0].args[0]).toBe("user@example.com")
  })

  it("keeps the first row when the same email is submitted twice", async () => {
    const { db, statement } = waitlistDb()
    const { env } = makeEnv({
      DB: {
        prepare: () => ({
          bind: (...args: unknown[]) => ({
            run: async () => {
              statement.run(...args)

              return {}
            },
          }),
        }),
      },
    })
    const now = spyOn(Date, "now").mockReturnValue(1000)

    try {
      await worker.fetch(
        jsonPost(JSON.stringify({ email: "User@Example.com" }), {
          "cf-connecting-ip": "1.2.3.4",
        }),
        env,
      )

      now.mockReturnValue(2000)
      await worker.fetch(
        jsonPost(JSON.stringify({ email: "user@example.COM" }), {
          "cf-connecting-ip": "5.6.7.8",
        }),
        env,
      )
    } finally {
      now.mockRestore()
    }

    const rows = db.query("SELECT email, created_at, ip_address FROM waitlist").all()

    expect(rows).toEqual([{ email: "user@example.com", created_at: 1000, ip_address: "1.2.3.4" }])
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

  it("returns 400 with no stack trace for malformed JSON", async () => {
    const { env, state } = makeEnv()
    const res = await worker.fetch(jsonPost("{not json"), env)
    const body = await res.text()

    expect(res.status).toBe(400)
    expect(body).toContain("Could not read that request.")
    expect(body).not.toContain("SyntaxError")
    expect(body).not.toContain("Unexpected token")
    expect(state.inserted).toHaveLength(0)
  })
})

describe("worker.fetch markdown pages", () => {
  it("serves two pages as markdown with distinct content and vary: Accept", async () => {
    const { env, requested } = pageEnv({
      "/about.md": "# About Vex\n",
      "/privacy.md": "# Privacy Vex\n",
    })
    const about = await worker.fetch(
      typedRequest("https://tryvex.cc/about", { headers: { accept: "text/markdown" } }),
      env,
    )
    const privacy = await worker.fetch(
      typedRequest("https://tryvex.cc/privacy", { headers: { accept: "text/markdown" } }),
      env,
    )

    expect(about.status).toBe(200)
    expect(about.headers.get("content-type")).toBe("text/markdown; charset=utf-8")
    expect(about.headers.get("vary")).toContain("Accept")
    expect(await about.text()).toBe("# About Vex\n")
    expect(privacy.status).toBe(200)
    expect(privacy.headers.get("vary")).toContain("Accept")
    expect(await privacy.text()).toBe("# Privacy Vex\n")
    expect(requested).toEqual(["/about.md", "/privacy.md"])
  })

  it("passes the HTML asset through with vary: Accept for a browser request", async () => {
    const { env } = pageEnv({})
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/privacy", { headers: { accept: "text/html" } }),
      env,
    )

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8")
    expect(res.headers.get("vary")).toContain("Accept")
    expect(await res.text()).toBe("<html>page</html>")
  })

  it("serves /?mode=agent as agent markdown with a Link header", async () => {
    const { env } = makeEnv()
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/?mode=agent", { headers: { accept: "text/html" } }),
      env,
    )
    const body = await res.text()

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8")
    expect(res.headers.get("vary")).toContain("Accept")
    expect(res.headers.get("link")).toContain('</index.md>; rel="alternate"')
    expect(body).toContain("# Vex: agent information")
    expect(body).not.toContain("title: Vex")
  })

  it("serves / as home markdown when Accept includes text/markdown", async () => {
    const { env } = makeEnv()
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/", { headers: { accept: "text/markdown" } }),
      env,
    )
    const body = await res.text()

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8")
    expect(res.headers.get("vary")).toContain("Accept")
    expect(body).toContain("title: Vex")
    expect(body).not.toContain("# Vex: agent information")
  })

  it("returns an empty body for HEAD on a markdown page", async () => {
    const { env } = pageEnv({ "/about.md": "# About Vex\n" })
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/about", {
        method: "HEAD",
        headers: { accept: "text/markdown" },
      }),
      env,
    )

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8")
    expect(await res.text()).toBe("")
  })

  it("selects HTML when text/markdown has quality 0", async () => {
    const { env } = pageEnv({ "/about.md": "# About Vex\n" })
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/about", {
        headers: { accept: "text/markdown;q=0, text/html" },
      }),
      env,
    )

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8")
    expect(await res.text()).toBe("<html>page</html>")
  })

  it("serves /index.md as markdown", async () => {
    const { env } = makeEnv()
    const res = await worker.fetch(typedRequest("https://tryvex.cc/index.md"), env)
    const body = await res.text()

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8")
    expect(res.headers.get("vary")).toContain("Accept")
    expect(body).toContain("title: Vex")
  })
})

describe("retired worker redirect", () => {
  it("redirects GET on app.tryvex.cc", () => {
    const res = retiredGet("https://app.tryvex.cc/")

    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("https://tryvex.cc/")
  })

  it("redirects HEAD on app.tryvex.cc", () => {
    const res = retiredGet("https://app.tryvex.cc/", { method: "HEAD" })

    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("https://tryvex.cc/")
  })

  it("returns 410 on api.tryvex.cc for GET and POST", () => {
    expect(retiredGet("https://api.tryvex.cc/").status).toBe(410)
    expect(retiredGet("https://api.tryvex.cc/", { method: "POST" }).status).toBe(410)
  })

  it("does not redirect POST or other hosts", () => {
    expect(retiredGet("https://app.tryvex.cc/", { method: "POST" }).status).toBe(410)
    expect(retiredGet("https://tryvex.cc/").status).toBe(410)
  })
})
