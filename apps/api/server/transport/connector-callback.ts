import {
  FIXED_CLIENT_CALLBACK_PATH,
  callbackOwnerKey,
  parseSignInState,
} from "@vex/core/connectors/mcp/oauth-clients"
import { identify } from "@vex/server/auth/workos"
import { isDisabled } from "@vex/server/usage/monthly-turns"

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
function signInFirst(answer: GrantAnswer) {
  const back = new URLSearchParams({ state: answer.state })

  if (answer.code) back.set("code", answer.code)

  if (answer.error) back.set("error", answer.error)

  const target = encodeURIComponent(`/${FIXED_CLIENT_CALLBACK_PATH}?${back}`)
  const response = page(
    "Sign in to finish connecting",
    `<h1>Sign in to finish connecting</h1><p>Use the Vex account that started the connection.</p><a class="button" href="/sign-in?redirect=${target}">Sign in</a>`,
    401,
  )

  response.headers.set("Cache-Control", "no-store")
  response.headers.set("Referrer-Policy", "no-referrer")

  return response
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

  if (!browser) return signInFirst(answer)

  if (browser !== owner) return landing(origin, "account")

  const disabled = await deps.disabled(owner)

  if (disabled) return landing(origin, "expired")

  const finished = await deps
    .finish(owner, answer)
    .then(() => true)
    .catch(() => false)

  return finished ? landing(origin) : landing(origin, "failed")
}
