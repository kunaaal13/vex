import {
  FIXED_CLIENT_CALLBACK_PATH,
  callbackOwnerKey,
  parseSignInState,
} from "@vex/core/connectors/mcp/oauth-clients"
import { identify } from "@vex/server/auth/workos"
import { isDisabled } from "@vex/server/usage/monthly-turns"

import { ReturnTo } from "../auth/workos"
import { page } from "../pages/page"

/** What one returning sign-in carries back to the hub that started it. */
interface GrantAnswer {
  state: string
  code: string | null
  error: string | null
}

/** The callback's reads and writes, so the identity binding is testable without a Worker. */
export interface SignInCallbackDeps {
  /** The account that started the sign-in for this server id, if it is still pending. */
  owner(serverId: string): Promise<string | null>
  /** The Vex account signed in on this browser, if any. */
  browserUser(request: Request): Promise<string | null>
  disabled(userId: string): Promise<boolean>
  /** Hands the answer to the owner's hub, which checks the state and trades the code. */
  finish(userId: string, answer: GrantAnswer): Promise<void>
}

/** The callback's dependencies from the Worker's bindings. */
export function signInCallbackDeps(env: Env): SignInCallbackDeps {
  return {
    owner: (serverId) => env.OAUTH_KV.get(callbackOwnerKey(serverId)),
    browserUser: async (request) => {
      // A browser session only: a bearer credential cannot have followed the provider's redirect.
      if (request.headers.get("Authorization")) return null

      return (await identify(request, env))?.id ?? null
    },
    disabled: (userId) => isDisabled(env, userId),
    finish: async (userId, answer) => {
      await env.USER_HUB.getByName(userId).finishGrant(answer)
    },
  }
}

/** Sends the browser to the connected page, with the reason when the sign-in did not finish. */
function landing(origin: string, error?: "expired" | "failed" | "account") {
  const done = new URL("/server-connected", origin)

  if (error) done.searchParams.set("error", error)

  return Response.redirect(done.toString(), 302)
}

/**
 * Asks the browser to sign in to Vex and come back here with the same answer. The code is bound to
 * the hub's PKCE verifier, so carrying it through sign-in does not let anyone else redeem it.
 */
function signInFirst(callback: string) {
  const returnTo = ReturnTo.safeParse(callback)
  const target = encodeURIComponent(returnTo.data ?? "/settings/mcp?tab=connectors")
  const heading = returnTo.success ? "Sign in to finish connecting" : "Sign in to reconnect"
  const message = returnTo.success
    ? "Use the Vex account that started the connection."
    : "Start a new connection from Settings → Plugins after you sign in."
  const response = page(
    heading,
    `<h1>${heading}</h1><p>${message}</p><a class="button" href="/sign-in?redirect=${target}">Sign in</a>`,
    401,
  )

  response.headers.set("Referrer-Policy", "no-referrer")

  return response
}

/** Prompts a signed-out browser to resume a successful remote connector callback. */
export function remoteSignInPrompt(request: Request, url: URL): Response | null {
  if (
    request.method !== "GET" ||
    request.headers.has("Authorization") ||
    request.headers.has("Upgrade") ||
    !/^\/agents\/user-hub\/[^/]+\/callback$/.test(url.pathname) ||
    url.searchParams.has("error")
  ) {
    return null
  }

  const state = url.searchParams.get("state")
  const code = url.searchParams.get("code")

  if (!state || !parseSignInState(state) || !code) return null

  const back = new URLSearchParams({ state, code })
  const issuer = url.searchParams.get("iss")

  if (issuer !== null) back.set("iss", issuer)

  return signInFirst(`${url.pathname}?${back}`)
}

/**
 * `/connectors/oauth/callback`: where fixed-client servers (Google) return from sign-in. The server
 * id in `state` names the hub that started it, and the browser must be signed in to that same
 * account: a sign-in link sent to someone else can never hand their tokens to the sender. The hub
 * checks the state and trades the code for tokens, then the user lands on the connected page.
 */
export async function mcpSignInCallback(
  request: Request,
  url: URL,
  origin: string,
  deps: SignInCallbackDeps,
): Promise<Response> {
  const state = url.searchParams.get("state")
  const serverId = parseSignInState(state)?.serverId
  const owner = serverId ? await deps.owner(serverId) : null

  if (!state || !owner) return landing(origin, "expired")

  const answer = { state, code: url.searchParams.get("code"), error: url.searchParams.get("error") }
  const browser = await deps.browserUser(request)

  if (!browser) {
    const back = new URLSearchParams({ state })

    if (answer.code) back.set("code", answer.code)

    if (answer.error) back.set("error", answer.error)

    return signInFirst(`/${FIXED_CLIENT_CALLBACK_PATH}?${back}`)
  }

  if (browser !== owner) return landing(origin, "account")

  const disabled = await deps.disabled(owner)

  if (disabled) return landing(origin, "expired")

  const finished = await deps
    .finish(owner, answer)
    .then(() => true)
    .catch(() => false)

  return finished ? landing(origin) : landing(origin, "failed")
}
