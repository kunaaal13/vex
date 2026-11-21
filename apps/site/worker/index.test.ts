// @ts-expect-error bun:test is a runtime module; its types are not in the worker tsconfig.
import { describe, expect, it } from "bun:test"

import worker from "./index"
import retired from "./retired"

type SiteRequest = Parameters<typeof worker.fetch>[0]
type SiteEnv = Parameters<typeof worker.fetch>[1]

function typedRequest(
  url: string,
  init: RequestInit<IncomingRequestCfProperties> = {},
): SiteRequest {
  return new Request<unknown, IncomingRequestCfProperties>(url, init)
}

/** The Worker only calls `fetch` on the assets binding; a test never connects a socket. */
function assets(fetch: (request: Request) => Promise<Response>): SiteEnv["ASSETS"] {
  return {
    fetch: (input, init) => fetch(new Request(input, init)),
    connect: () => {
      throw new Error("The assets binding has no sockets in tests.")
    },
  }
}

function makeEnv(): SiteEnv {
  return { ASSETS: assets(async () => new Response("not found", { status: 404 })) }
}

function pageEnv(pages: Record<string, string>) {
  const requested: string[] = []

  return {
    env: {
      ASSETS: assets(async (request) => {
        const pathname = new URL(request.url).pathname
        const markdown = pages[pathname]

        requested.push(pathname)

        if (markdown !== undefined) return new Response(markdown)

        return new Response("<html>page</html>", {
          headers: { "content-type": "text/html; charset=utf-8" },
        })
      }),
    },
    requested,
  }
}

function retiredGet(url: string, init?: RequestInit<IncomingRequestCfProperties>) {
  return retired.fetch(typedRequest(url, init))
}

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
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/?mode=agent", { headers: { accept: "text/html" } }),
      makeEnv(),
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
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/", { headers: { accept: "text/markdown" } }),
      makeEnv(),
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
    const res = await worker.fetch(typedRequest("https://tryvex.cc/index.md"), makeEnv())
    const body = await res.text()

    expect(res.status).toBe(200)
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8")
    expect(res.headers.get("vary")).toContain("Accept")
    expect(body).toContain("title: Vex")
  })

  it("keeps the 404 when a negotiated markdown asset is missing", async () => {
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/about", { headers: { accept: "text/markdown" } }),
      makeEnv(),
    )

    expect(res.status).toBe(404)
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8")
    expect(await res.text()).toContain("# Page not found")
  })

  it("keeps a server error from the markdown asset without its body", async () => {
    const env: SiteEnv = { ASSETS: assets(async () => new Response("boom", { status: 503 })) }
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/privacy", { headers: { accept: "text/markdown" } }),
      env,
    )

    expect(res.status).toBe(503)
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8")
    expect(await res.text()).not.toContain("boom")
  })
})

const HOME_HTML = `<!doctype html><html><body><div class="access" data-access>
<form id="waitlist" action="/api/waitlist" method="post" data-waitlist></form>
</div></body></html>`

function homeEnv(mode?: string): SiteEnv {
  return {
    ASSETS: assets(
      async () =>
        new Response(HOME_HTML, { headers: { "content-type": "text/html; charset=utf-8" } }),
    ),
    ...(mode === undefined ? {} : { VEX_SITE_MODE: mode }),
  }
}

describe("worker.fetch access modes", () => {
  it("serves the waitlist form by default", async () => {
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/", { headers: { accept: "text/html" } }),
      homeEnv(),
    )
    const body = await res.text()

    expect(res.status).toBe(200)
    expect(body).toContain("data-waitlist")
    expect(body).not.toContain("whop.com")
  })

  it("swaps the access panel for the checkout link in checkout mode", async () => {
    const res = await worker.fetch(
      typedRequest("https://tryvex.cc/", { headers: { accept: "text/html" } }),
      homeEnv("checkout"),
    )
    const body = await res.text()

    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toBe("no-store")
    expect(body).toContain("https://whop.com/checkout/plan_h9kcP6Hg32KKt")
    expect(body).toContain("pay $29 a month")
    expect(body).toContain('href="/welcome"')
    expect(body).not.toContain("data-waitlist")
    expect(body).not.toContain("when access opens")
  })

  it("only marks a paid visitor as welcome in checkout mode", async () => {
    const pending = await worker.fetch(typedRequest("https://tryvex.cc/welcome"), homeEnv())
    const paid = await worker.fetch(typedRequest("https://tryvex.cc/welcome"), homeEnv("checkout"))

    expect(pending.status).toBe(302)
    expect(pending.headers.get("location")).toBe("/#waitlist")
    expect(paid.status).toBe(302)
    expect(paid.headers.get("location")).toBe("https://app.tryvex.cc/welcome")
  })
})

const LANDING_COOKIE = `__Secure-vex_landing=${"a".repeat(43)}`

function returningVisitor() {
  return typedRequest("https://tryvex.cc/", {
    headers: { accept: "text/html", cookie: LANDING_COOKIE },
  })
}

describe("worker.fetch returning visitors", () => {
  it("sends a visitor with an active session to the app", async () => {
    const env: SiteEnv = { ...homeEnv(), LANDING_SESSION: { isActive: async () => true } }
    const res = await worker.fetch(returningVisitor(), env)

    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe("https://app.tryvex.cc/")
  })

  it("serves the public page when the session check stalls", async () => {
    const env: SiteEnv = {
      ...homeEnv(),
      LANDING_SESSION: { isActive: () => new Promise<boolean>(() => {}) },
    }
    const started = Date.now()
    const res = await worker.fetch(returningVisitor(), env)

    expect(res.status).toBe(200)
    expect(await res.text()).toContain("data-waitlist")
    expect(Date.now() - started).toBeLessThan(3000)
  }, 10_000)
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
