// tryvex.cc Worker. The assets layer serves static files before this runs (see
// run_worker_first in wrangler.toml): the home page and the markdown twins of
// the few pages it owns, plus the agent view of the home page.

export interface Env {
  ASSETS: Fetcher
}

const MARKDOWN_PAGES: Record<string, string> = {
  "/about": "/about.md",
  "/privacy": "/privacy.md",
}

const HOME_MARKDOWN = `---
title: Vex
description: A team of cloud agents you talk to in plain words.
canonical: https://tryvex.cc/
---

# Vex

Vex is a team of cloud agents you talk to in plain words. Each one keeps its own memory and asks
before it acts.

They run in the cloud, and you use them from a browser. To start, you sign in with your ChatGPT or
Claude plan, or connect your own key.

Vex costs $29 a month. Pay on the homepage at https://tryvex.cc/. After you pay, open
https://vex-api.kartik-9f9.workers.dev, enter the address you paid with, and the invitation follows.

The desktop app is not available yet.

For more information, see https://tryvex.cc/llms.txt.
`

const AGENT_MARKDOWN = `# Vex: agent information

Vex is a team of cloud agents a person talks to in plain words. Each one keeps its own memory and
asks before it acts. They run in the cloud and are used from a browser. A person signs in with a
ChatGPT or Claude plan, or connects their own AI provider key.

## Price and access

Vex costs $29 a month. There is no free plan and no trial. Payment is taken on a Whop checkout page
opened from the homepage, and the site stores nothing about a visitor and exposes no API. After
payment, the buyer opens https://vex-api.kartik-9f9.workers.dev and enters the address that paid.
That page checks the purchase and sends an invitation. The invitee opens it, sets a password and
signs in. The page a buyer lands on after paying is https://tryvex.cc/welcome.

## What it does

- A person types what they want in ordinary sentences. There are no commands to learn.
- Each agent keeps its own memory, so it knows how that person likes things done.
- An agent shows what it is about to do and waits for approval. A rule written once in English
  stands in for that approval.
- The intelligence comes from the person's ChatGPT or Claude plan, or from their own AI provider
  key.

The desktop app is not available yet.

## Links

- Homepage: https://tryvex.cc/
- About: https://tryvex.cc/about
- Privacy: https://tryvex.cc/privacy
- Pricing: https://tryvex.cc/pricing.md
- Agent guidance: https://tryvex.cc/llms.txt
- Sitemap: https://tryvex.cc/sitemap.xml
`
const HOME_LINKS =
  '</index.md>; rel="alternate"; type="text/markdown", </sitemap.xml>; rel="sitemap", </llms.txt>; rel="describedby"; type="text/plain"'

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

export default {
  async fetch(request, env): Promise<Response> {
    const url = new URL(request.url)
    const { pathname } = url
    const isRead = request.method === "GET" || request.method === "HEAD"
    const markdown = isRead && acceptsMarkdown(request)
    const mdPath = MARKDOWN_PAGES[pathname]

    if (mdPath !== undefined && markdown) {
      const md = await env.ASSETS.fetch(new Request(new URL(mdPath, request.url), request))

      return markdownResponse(request, await md.text())
    }

    if (pathname === "/index.md" && isRead) return markdownResponse(request, HOME_MARKDOWN)

    if (pathname === "/" && isRead && url.searchParams.get("mode") === "agent") {
      const response = markdownResponse(request, AGENT_MARKDOWN)

      response.headers.set("link", HOME_LINKS)

      return response
    }

    if (pathname === "/" && markdown) {
      const response = markdownResponse(request, HOME_MARKDOWN)

      response.headers.set("link", HOME_LINKS)

      return response
    }

    const asset = await env.ASSETS.fetch(request)

    if (asset.status === 404 && markdown) {
      return markdownResponse(
        request,
        "# Page not found\n\nThis page does not exist. See https://tryvex.cc/llms.txt for information about Vex.\n",
        404,
      )
    }

    if (pathname !== "/" && asset.status !== 404 && mdPath === undefined) return asset

    const response = new Response(asset.body, asset)

    response.headers.append("vary", "Accept")

    if (pathname === "/") response.headers.set("link", HOME_LINKS)

    return response
  },
} satisfies ExportedHandler<Env>
