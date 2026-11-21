import { OAuthProvider, type OAuthProviderOptions } from "@cloudflare/workers-oauth-provider"
import { parseAgentPath } from "@vex/core/auth/access"
import { FIXED_CLIENT_CALLBACK_PATH } from "@vex/core/connectors/mcp/oauth-clients"
import { landingSessionActive, pruneWorkosState } from "@vex/server/auth/workos"
import { deliverAccountUsageAdjustments } from "@vex/server/database/account-usage-adjustments"
import { accountUsageBindings } from "@vex/server/database/account-usage-routing"
import { transferAccountUsage } from "@vex/server/database/account-usage-transfer"
import { reportD1Capacity } from "@vex/server/database/d1-capacity"
import { MCP_SCOPES, READ_SCOPE } from "@vex/server/mcp/mcp-tools"
import { archiveMonthlyUsage } from "@vex/server/usage/monthly-archive"
import { prunePlatformWebUsage } from "@vex/server/usage/platform-web"
import { platformWebUsageShards } from "@vex/server/usage/platform-web-shards"
import { WorkerEntrypoint } from "cloudflare:workers"

import { api } from "./api/app"
import { runGitHubCiPublisher } from "./github/ci"
import { runGitHubReviews } from "./github/reviews"
import { pages, pageMissed } from "./pages/pages"
import { agentRequest } from "./transport/agents"
import { webhookDeps } from "./transport/bindings"
import { mcpSignInCallback, signInCallbackDeps } from "./transport/connector-callback"
import { gateway } from "./transport/gateway"
import { githubWebhook } from "./transport/github-webhook"
import { authorize, mcpApi } from "./transport/mcp"
import { runner } from "./transport/runner"
import { webhook } from "./transport/webhook"

export { BotAgent } from "./durable-objects/bot-agent"

export { RoomAgent } from "./durable-objects/room-agent"

export { RunnerHub } from "./durable-objects/runner-hub"

export { Sandbox } from "./durable-objects/sandbox"

export { UserHub } from "./durable-objects/user-hub"

/** Private Workers RPC for the waitlist site's homepage redirect. */
export class LandingSession extends WorkerEntrypoint<Env> {
  isActive(hint: string): Promise<boolean> {
    return landingSessionActive(this.env, hint)
  }
}

const OAUTH_AUTHORIZE = "/oauth/authorize"

/** Vex's own routes: the gateway, hooks, runners, API, agents, then pages and the app itself. */
const app = {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)

    if (url.pathname === "/gw/mcp") return gateway(request, env)

    if (url.pathname === OAUTH_AUTHORIZE) return authorize(request, env, oauthOptions(env))

    if (url.pathname === `/${FIXED_CLIENT_CALLBACK_PATH}`)
      return mcpSignInCallback(request, url, env.VEX_ORIGIN, signInCallbackDeps(env))

    if (url.pathname === "/hooks/github/app") return githubWebhook(request, env)

    if (url.pathname.startsWith("/hooks/")) return webhook(request, url, webhookDeps(env))

    if (url.pathname.startsWith("/runner/")) return runner(request, env, url)

    // `/api` without the slash is not a route either, and must not reach the page.
    if (url.pathname === "/api" || url.pathname.startsWith("/api/"))
      return api.fetch(request, env, ctx)

    const target = parseAgentPath(url.pathname)

    if (target) return agentRequest(request, env, url, target)

    // The server's own pages first: the WorkOS callback, sign-in, download. Everything the router
    // marks as not its own is the app: the renderer's built files, or its shell for a route.
    const page = await pages.fetch(request, env, ctx)

    return pageMissed(page) ? servedAsset(request, env) : page
  },
} satisfies ExportedHandler<Env>

/**
 * The page a browser reads, with the same three protections the server's own pages set. The page
 * comes from the assets binding, which sets none of them, and it runs the whole app, so framing,
 * referrer leakage and a foreign script are worth refusing here too.
 */
async function servedAsset(request: Request, env: Env): Promise<Response> {
  const asset = await env.ASSETS.fetch(request)
  const response = new Response(asset.body, asset)

  response.headers.set("Content-Security-Policy", APP_CSP)
  response.headers.set("X-Frame-Options", "DENY")
  response.headers.set("Referrer-Policy", "no-referrer")

  return response
}

/**
 * What the app may load: its own files only, plus inline styles (every component sets a style
 * attribute) and data or blob images and media (avatars, attachments, voice notes). The sockets go
 * to this origin, which `connect-src 'self'` allows.
 */
const APP_CSP = [
  "default-src 'self'",
  // The bundled Markdown renderer compiles WebAssembly when its chunk loads.
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  "media-src 'self' blob:",
  "connect-src 'self' https://api.workos.com https://us.i.posthog.com https://eu.i.posthog.com https://us-assets.i.posthog.com https://eu-assets.i.posthog.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ")

/**
 * The OAuth server MCP clients sign in through; `/mcp` accepts only its tokens. The resource is the
 * app's own `/mcp`, so the options depend on where it runs (`VEX_ORIGIN`).
 */
function oauthOptions(env: Env): OAuthProviderOptions<Env> {
  return {
    apiRoute: "/mcp",
    apiHandler: mcpApi,
    defaultHandler: app,
    authorizeEndpoint: OAUTH_AUTHORIZE,
    tokenEndpoint: "/oauth/token",
    clientRegistrationEndpoint: "/oauth/register",
    scopesSupported: [...MCP_SCOPES],
    requiredScopes: [READ_SCOPE],
    resourceMetadata: { resource: `${env.VEX_ORIGIN}/mcp` },
  }
}

/** One provider per isolate, made on the first request (its options need `env`). */
let provider: OAuthProvider<Env> | undefined

export default {
  fetch(request, env, ctx) {
    provider ??= new OAuthProvider<Env>(oauthOptions(env))

    return provider.fetch(request, env, ctx)
  },
  async scheduled(event, env) {
    if (event.cron === "* * * * *") {
      await Promise.all([runGitHubReviews(env), runGitHubCiPublisher(env)])

      return
    }

    if (event.cron === "23 * * * *") {
      await moveShardHistory(env, event.scheduledTime)

      return
    }

    if (event.cron === "*/5 * * * *") {
      await deliverAccountUsageAdjustments(env)

      return
    }

    if (event.cron === "*/15 * * * *") {
      for (let move = 0; move < 8; move++) {
        const transferred = await transferAccountUsage(env)

        if (!transferred) break
      }

      return
    }

    const shards = platformWebUsageShards(env.PLATFORM_WEB_USAGE_SHARDS)
    const results = await Promise.allSettled([
      pruneWorkosState(env.DB, event.scheduledTime),
      prunePlatformWebUsage(env, event.scheduledTime),
      moveUsageHistory(env, event.scheduledTime),
      reportD1Capacity("vex-core", env.DB),
      ...shards.map(({ binding }) => reportD1Capacity(binding, env[binding])),
    ])

    for (const result of results) {
      if (result.status === "rejected") throw result.reason
    }
  },
} satisfies ExportedHandler<Env>

async function moveUsageHistory(env: Env, at: number) {
  const moved = await archiveMonthlyUsage(env.DB, env, at)

  if (moved > 0) console.info("d1.usage_history.archived", { rows: moved })
}

async function moveShardHistory(env: Env, at: number) {
  if (!env.USAGE_HISTORY_SHARDS || !env.ACCOUNT_USAGE_SHARDS) return

  const bindings = accountUsageBindings(env)
  const binding = bindings[Math.floor(at / 3_600_000) % bindings.length]
  const shard = binding ? env[binding] : undefined

  if (!binding || !shard) throw new Error("The account usage history source is unavailable.")

  const moved = await archiveMonthlyUsage(shard, env, at, undefined, { core: env.DB, binding })

  if (moved > 0) console.info("d1.usage_history.archived", { binding, rows: moved })
}
