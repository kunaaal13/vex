import { posthogBrowserConfig } from "@vex/server/analytics/posthog"
import { reportD1Capacity } from "@vex/server/database/d1-capacity"

import { type WaitlistBindings, waitlistRequest } from "./waitlist"
import { moveWaitlistBucket } from "./waitlist-storage"

export interface Env extends WaitlistBindings {
  ASSETS: Fetcher
  LANDING_SESSION?: { isActive(hint: string): Promise<boolean> }
  VEX_SITE_MODE?: string
}

const MARKDOWN_PAGES: Record<string, string> = {
  "/about": "/about.md",
  "/privacy": "/privacy.md",
}

const homeMarkdown = (access: string) => `---
title: Vex
description: A team of cloud agents you talk to in plain words.
canonical: https://tryvex.cc/
---

# Vex

Vex is a team of cloud agents you talk to in plain words. Each one keeps its own memory and asks
before it acts.

They run in the cloud. Use them in your browser and connect your own AI provider key if you need one.

${access}

For more information, see https://tryvex.cc/llms.txt.
`

const agentMarkdown = (access: string) => `# Vex: agent information

Vex is a team of cloud agents a person talks to in plain words. Each one keeps its own memory and
asks before it acts. They run in the cloud and are used from a browser.

## Price and access

${access}

## What it does

- A person types what they want in ordinary sentences. There are no commands to learn.
- Each agent keeps its own memory, so it knows how that person likes things done.
- An agent shows what it is about to do and waits for approval. A rule written once in English
  stands in for that approval.

## Links

- Homepage: https://tryvex.cc/
- About: https://tryvex.cc/about
- Privacy: https://tryvex.cc/privacy
- Pricing: https://tryvex.cc/pricing.md
- Agent guidance: https://tryvex.cc/llms.txt
- Sitemap: https://tryvex.cc/sitemap.xml
`
const WAITLIST_ACCESS =
  "Vex is in early access. Join the free waitlist at https://tryvex.cc/ to hear when access opens."
const CHECKOUT_ACCESS =
  "Vex costs $29 a month. Pay at https://tryvex.cc/, then request your invitation at https://app.tryvex.cc/welcome with the email you used at checkout."
const CHECKOUT_HTML = `
<div class="join">
  <a class="button" href="https://whop.com/checkout/plan_h9kcP6Hg32KKt" data-analytics-action="checkout"
    ><span>pay $29 a month</span>
    <svg
      class="button-arrow"
      width="16"
      height="16"
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
    >
      <path d="M2.5 8h10" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
      <path
        d="M8.5 4l4 4-4 4"
        stroke="currentColor"
        stroke-width="1.3"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg></a
  >
</div>
<p class="fine"><a href="/welcome" data-analytics-action="get_access">already paid? get access</a></p>
<p class="fine">
  payment goes through whop. read the <a href="/privacy" data-analytics-action="privacy">privacy notice</a>.
</p>
`

const HOME_LINKS =
  '</index.md>; rel="alternate"; type="text/markdown", </sitemap.xml>; rel="sitemap", </llms.txt>; rel="describedby"; type="text/plain"'

/** How long the home page waits on the session check before serving the public page. */
const SESSION_CHECK_DEADLINE_MS = 1500

/** Resolves the session check, or false once the deadline passes first. */
async function activeWithin(check: Promise<boolean>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const deadline = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), ms)
  })

  try {
    return await Promise.race([check, deadline])
  } finally {
    clearTimeout(timer)
  }
}

async function signedInRedirect(request: Request, env: Env): Promise<Response | null> {
  const hint = request.headers
    .get("Cookie")
    ?.match(/(?:^|;\s*)__Secure-vex_landing=([\w-]{43})(?:;|$)/)?.[1]

  if (!hint || !env.LANDING_SESSION) return null

  try {
    const active = await activeWithin(env.LANDING_SESSION.isActive(hint), SESSION_CHECK_DEADLINE_MS)

    if (!active) return null

    return new Response(null, {
      status: 302,
      headers: {
        location: "https://app.tryvex.cc/",
        "cache-control": "private, no-store",
        vary: "Cookie, Accept",
      },
    })
  } catch {
    return null
  }
}

function acceptsMarkdown(request: Request): boolean {
  const accept = request.headers.get("accept") ?? ""

  return accept.split(",").some((entry) => {
    const [type, ...params] = entry.trim().toLowerCase().split(";")
    const quality = params.map((param) => param.trim()).find((param) => param.startsWith("q="))

    return (
      type?.trim() === "text/markdown" && (quality === undefined || Number(quality.slice(2)) > 0)
    )
  })
}

function markdownResponse(request: Request, body: string, status = 200): Response {
  return new Response(request.method === "HEAD" ? null : body, {
    status,
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "cache-control": "no-store",
      vary: "Accept",
      "x-content-type-options": "nosniff",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer",
    },
  })
}

const NOT_FOUND_MARKDOWN =
  "# Page not found\n\nThis page does not exist. See https://tryvex.cc/llms.txt for information about Vex.\n"
const UNAVAILABLE_MARKDOWN =
  "# Page unavailable\n\nThis page could not be loaded. Try again shortly, or see https://tryvex.cc/llms.txt for information about Vex.\n"

/** Answers a failed markdown read with its own status and a body that never echoes the asset's. */
function markdownFailure(request: Request, status: number): Response {
  const body = status === 404 ? NOT_FOUND_MARKDOWN : UNAVAILABLE_MARKDOWN

  return markdownResponse(request, body, status)
}

export default {
  async scheduled(event, env) {
    if (event.cron === "37 3 * * *") await reportD1Capacity("vex-waitlist", env.DB)

    if (event.cron === "*/15 * * * *") await moveWaitlistBucket(env)
  },
  async fetch(request, env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)
    const { pathname } = url
    const checkout = env.VEX_SITE_MODE === "checkout"
    const access = checkout ? CHECKOUT_ACCESS : WAITLIST_ACCESS

    if (pathname === "/api/analytics" && request.method === "GET") {
      return Response.json(posthogBrowserConfig(env), { headers: { "cache-control": "no-store" } })
    }

    if (pathname === "/api/waitlist") return waitlistRequest(request, env, checkout, ctx)

    const isRead = request.method === "GET" || request.method === "HEAD"
    const markdown = isRead && acceptsMarkdown(request)
    const mdPath = MARKDOWN_PAGES[pathname]

    if (pathname === "/welcome" && isRead) {
      return new Response(null, {
        status: 302,
        headers: {
          location: checkout ? "https://app.tryvex.cc/welcome" : "/#waitlist",
          "cache-control": "no-store",
        },
      })
    }

    if (mdPath !== undefined && markdown) {
      const md = await env.ASSETS.fetch(new Request(new URL(mdPath, request.url), request))

      if (!md.ok) return markdownFailure(request, md.status)

      return markdownResponse(request, await md.text())
    }

    if (pathname === "/pricing.md" && isRead) {
      return markdownResponse(request, `# Vex pricing\n\n${access}\n`)
    }

    if (pathname === "/index.md" && isRead) return markdownResponse(request, homeMarkdown(access))

    if (pathname === "/" && isRead && url.searchParams.get("mode") === "agent") {
      const response = markdownResponse(request, agentMarkdown(access))

      response.headers.set("link", HOME_LINKS)

      return response
    }

    if (pathname === "/" && markdown) {
      const response = markdownResponse(request, homeMarkdown(access))

      response.headers.set("link", HOME_LINKS)

      return response
    }

    const home = pathname === "/" || pathname === "/index.html"

    if (home && isRead && !markdown) {
      const app = await signedInRedirect(request, env)

      if (app) return app
    }

    const assetRequest =
      home && isRead ? new Request(new URL("/", request.url), { method: request.method }) : request
    const asset = await env.ASSETS.fetch(assetRequest)

    if (asset.status === 404 && markdown) return markdownFailure(request, 404)

    if (!home && asset.status !== 404 && mdPath === undefined) return asset

    const response = new Response(asset.body, asset)

    response.headers.append("vary", "Accept")

    if (home) {
      response.headers.append("vary", "Cookie")
      response.headers.set("link", HOME_LINKS)
      response.headers.set("cache-control", "no-store")
      response.headers.delete("etag")

      if (checkout && asset.ok && response.body) {
        return new HTMLRewriter()
          .on("[data-access]", {
            element: (el) => {
              el.setInnerContent(CHECKOUT_HTML, { html: true })
            },
          })
          .transform(response)
      }
    }

    return response
  },
} satisfies ExportedHandler<Env>
