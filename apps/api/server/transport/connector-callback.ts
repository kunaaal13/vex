import { callbackOwnerKey, parseSignInState } from "@vex/core/connectors/mcp/oauth-clients"
import { isDisabled } from "@vex/server/usage/monthly-turns"
import { getAgentByName } from "agents"

/**
 * `/connectors/oauth/callback`: where fixed-client servers (Google) return from sign-in. The server
 * id in `state` names the hub that started it; the hub checks the state and trades the code for
 * tokens, then the user lands on the connected page.
 */
export async function mcpSignInCallback(env: Env, url: URL): Promise<Response> {
  const state = url.searchParams.get("state")
  const serverId = parseSignInState(state)?.serverId
  const userId = serverId ? await env.OAUTH_KV.get(callbackOwnerKey(serverId)) : null
  const done = new URL("/server-connected", env.BETTER_AUTH_URL)

  if (!state || !userId || (await isDisabled(env.DB, userId))) {
    done.searchParams.set("error", "expired")

    return Response.redirect(done.toString(), 302)
  }

  const finished = await (
    await getAgentByName(env.USER_HUB, userId)
  )
    .finishGrant({
      state,
      code: url.searchParams.get("code"),
      error: url.searchParams.get("error"),
    })
    .then(() => true)
    .catch(() => false)

  if (!finished) done.searchParams.set("error", "failed")

  return Response.redirect(done.toString(), 302)
}
