import { OAuthProvider, type OAuthProviderOptions } from "@cloudflare/workers-oauth-provider"
import { parseAgentPath } from "@vex/core/auth/access"
import { FIXED_CLIENT_CALLBACK_PATH } from "@vex/core/connectors/mcp/oauth-clients"
import { MCP_SCOPES, READ_SCOPE } from "@vex/server/mcp/mcp-tools"

import { api } from "./api/app"
import { pages } from "./pages"
import { agentRequest } from "./transport/agents"
import { mcpSignInCallback } from "./transport/connector-callback"
import { gateway } from "./transport/gateway"
import { authorize, mcpApi } from "./transport/mcp"
import { runner } from "./transport/runner"
import { webhook } from "./transport/webhook"

export { BotAgent } from "./durable-objects/bot-agent"

export { RoomAgent } from "./durable-objects/room-agent"

export { RunnerHub } from "./durable-objects/runner-hub"

export { Sandbox } from "./durable-objects/sandbox"

export { UserHub } from "./durable-objects/user-hub"

const OAUTH_AUTHORIZE = "/oauth/authorize"

/** Vex's own routes: the gateway, hooks, runners, API, MCP sign-in, agents, then pages and the app. */
const app = {
  async fetch(request, env) {
    const url = new URL(request.url)

    if (url.pathname === "/gw/mcp") return gateway(request, env)

    if (url.pathname === OAUTH_AUTHORIZE) return authorize(request, env, oauthOptions(env))

    if (url.pathname === `/${FIXED_CLIENT_CALLBACK_PATH}`) return mcpSignInCallback(env, url)

    if (url.pathname.startsWith("/hooks/")) return webhook(request, env, url)

    if (url.pathname.startsWith("/runner/")) return runner(request, env, url)

    if (url.pathname.startsWith("/api/")) return api.fetch(request, env)

    const target = parseAgentPath(new URL(request.url).pathname)

    if (target) return agentRequest(request, env, url, target)

    // The app's own server pages first: download, invites, the beta's sign-in form, MCP OAuth.
    const page = await pages.fetch(request, env)

    // Anything the page router does not own is the app itself: the renderer's built files, or its
    // shell for a route.
    return page.headers.get("x-vex-app-page") ? env.ASSETS.fetch(request) : page
  },
} satisfies ExportedHandler<Env>

/**
 * The OAuth server MCP clients sign in through; `/mcp` accepts only its tokens. The resource is the
 * app's own `/mcp`, so the options depend on where it runs (`BETTER_AUTH_URL`).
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
    resourceMetadata: { resource: `${env.BETTER_AUTH_URL}/mcp` },
  }
}

/** One provider per isolate, made on the first request (its options need `env`). */
let provider: OAuthProvider<Env> | undefined

export default {
  fetch(request, env, ctx) {
    provider ??= new OAuthProvider<Env>(oauthOptions(env))

    return provider.fetch(request, env, ctx)
  },
} satisfies ExportedHandler<Env>
