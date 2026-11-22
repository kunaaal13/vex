import { PluginSlug } from "@vex/core/plugins/schema"
import { WORKOS_SESSION_COOKIE, identify } from "@vex/server/auth/workos"
import { composioClientOf } from "@vex/server/plugins/composio"
import { Hono, type Context } from "hono"
import { getCookie } from "hono/cookie"
import { z } from "zod"

import { escape, page } from "../pages/page"
import { readBody } from "../transport/read-body"

type VerifierContext = Context<{ Bindings: Env }>

const PATH = "/plugins/verify"
const SessionUri = z
  .string()
  .min(1)
  .max(2048)
  .regex(/^[^\s\p{Cc}]+$/u)

/** Returns to Plugins with a search for the app that started sign-in. */
export function webPluginsPath(toolkit?: string): string {
  const parsed = PluginSlug.safeParse(toolkit)

  return parsed.success
    ? `/settings/mcp?${new URLSearchParams({ toolkit: parsed.data })}`
    : "/settings/mcp"
}

function privatePage(title: string, body: string, status: 200 | 400 | 401 | 403 | 503 = 200) {
  const response = page(title, body, status)

  response.headers.set("Referrer-Policy", "no-referrer")

  return response
}

function retryPage(status: 400 | 403 | 503) {
  return privatePage(
    "Plugin sign-in paused",
    '<h1>Plugin sign-in paused</h1><p>Open Plugins and start the connection again.</p><a class="button" href="/settings/mcp">Open Plugins</a>',
    status,
  )
}

function signInPage(sessionUri: string) {
  const query = new URLSearchParams({ session_uri: sessionUri })
  const target = encodeURIComponent(`${PATH}?${query}`)

  return privatePage(
    "Sign in to finish connecting",
    `<h1>Sign in to finish connecting</h1><p>Use the Vex account that started the connection.</p><a class="button" href="/sign-in?redirect=${target}">Sign in</a>`,
    401,
  )
}

function identifyBrowser(c: VerifierContext) {
  if (!getCookie(c, WORKOS_SESSION_COOKIE) || c.req.header("Authorization")) return null

  return identify(c.req.raw, c.env)
}

/** Browser identity check for the Composio project callback verifier. */
export const pluginVerifier = new Hono<{ Bindings: Env }>()
  .get(PATH, async (c) => {
    const session = SessionUri.safeParse(c.req.query("session_uri"))

    if (!session.success) return retryPage(400)

    const identity = await identifyBrowser(c)

    if (!identity) return signInPage(session.data)

    return privatePage(
      "Finish connecting your plugin",
      `<h1>Finish connecting your plugin</h1>
<p>Connect the plugin to ${escape(identity.email)}.</p>
<form method="post" action="${PATH}">
<input type="hidden" name="session_uri" value="${escape(session.data)}">
<button class="button" type="submit">Finish connecting</button>
</form>`,
    )
  })
  .post(PATH, async (c) => {
    if (c.req.header("Origin") !== new URL(c.env.VEX_ORIGIN).origin) return retryPage(403)

    if (c.req.header("Content-Type")?.split(";")[0] !== "application/x-www-form-urlencoded") {
      return retryPage(400)
    }

    const bytes = await readBody(c.req.raw.body, 8192)
    const input = bytes ? new URLSearchParams(new TextDecoder().decode(bytes)) : null
    const session = SessionUri.safeParse(input?.get("session_uri"))

    if (!session.success) return retryPage(400)

    const identity = await identifyBrowser(c)

    if (!identity) return signInPage(session.data)

    const composio = composioClientOf(c.env)

    if (!composio) return retryPage(503)

    let verified

    try {
      verified = await composio.completeAuth(identity.id, session.data)
    } catch {
      return retryPage(400)
    }

    // The provider has already activated the account. A failed cache refresh cannot undo it.
    const surface = await c.env.USER_HUB.getByName(identity.id)
      .completePluginLink(verified.toolkit_slug, verified.connected_account_id)
      .catch(() => "web" as const)
    const browserSettings = webPluginsPath(verified.toolkit_slug)

    if (surface === "web") {
      c.header("Cache-Control", "no-store")
      c.header("Referrer-Policy", "no-referrer")

      return c.redirect(browserSettings, 303)
    }

    const response = page(
      "Plugin connected",
      `<h1>Plugin connected</h1><a class="button" href="vex://settings/mcp">Open Vex</a><a class="link" href="${escape(browserSettings)}">Open in browser</a>`,
      200,
      "vex://settings/mcp",
    )

    response.headers.set("Referrer-Policy", "no-referrer")

    return response
  })
