import { VIEW_CSP, VIEW_FRAME_HTML, VIEW_FRAME_PATH } from "@vex/core/attachments/view-frame"
import { isUndefined } from "@vex/core/utils/guards"
import { WORKOS_SESSION_COOKIE, identifySession } from "@vex/server/auth/workos"
import { Hono } from "hono"
import { getCookie } from "hono/cookie"

import { setLandingHint } from "../auth/landing-cookie"
import { runnerDevicePages } from "../auth/runner-device"
import { welcomeDoorFor, welcomeRoutes } from "../auth/welcome"
import { type SignInPages, signInRoute, workosRoutes } from "../auth/workos"
import { pluginVerifier, webPluginsPath } from "../plugins/verifier"
import { escape, page } from "./page"

/** The desktop app's link scheme. */
const APP_SCHEME = "vex"

/** The scheme installs made before the rename registered; their links still open the same pages. */
const LEGACY_APP_SCHEME = "kriyabot"

/** The same app page under the scheme older installs registered. */
const legacyOf = (link: string) => link.replace(`${APP_SCHEME}://`, `${LEGACY_APP_SCHEME}://`)

/** The way back for a desktop app too old to know `vex://`, under a primary button. */
const legacyLink = (link: string) =>
  `<a class="link" href="${escape(legacyOf(link))}">Using an older version? Open it anyway</a>`

/** Where a finished MCP server sign-in lands in the app: Settings → Plugins. */
const MCP_SETTINGS_LINK = `${APP_SCHEME}://settings/mcp`

/** Where sign-in hands the desktop app its ticket, or the reason it stopped. */
const SIGNED_IN_LINK = `${APP_SCHEME}://signed-in`

const LANDING_ORIGINS = new Set(["https://tryvex.cc", "https://www.tryvex.cc"])

/** Sends the browser back into the desktop app with `params`, with a button if it does not open. */
function backToApp(heading: string, message: string, params: Record<string, string>): Response {
  const link = new URL(SIGNED_IN_LINK)

  for (const [name, value] of Object.entries(params)) link.searchParams.set(name, value)

  return page(
    heading,
    `<h1>${escape(heading)}</h1>
<p>${escape(message)}</p>
<a class="button" href="${escape(link.toString())}">Open Vex</a>
${legacyLink(link.toString())}`,
    200,
    link.toString(),
  )
}

function signInProblem(heading: string, message: string, status: 400 | 503, returnTo?: string) {
  const retry = returnTo ? `/sign-in?${new URLSearchParams({ redirect: returnTo })}` : "/sign-in"
  const response = page(
    heading,
    `<h1>${escape(heading)}</h1><p>${escape(message)}</p><a class="button" href="${escape(retry)}">Try again</a>`,
    status,
  )

  response.headers.set("Referrer-Policy", "no-referrer")

  return response
}

const signInPages: SignInPages = {
  finishDesktop: (params) =>
    params.ticket
      ? backToApp("Signed in", "You can close this tab.", params)
      : backToApp("Sign-in didn't finish", "Go back to Vex and try again.", params),
  unavailable: (returnTo) =>
    signInProblem(
      "Sign-in is unavailable",
      "Vex could not reach the sign-in service. Try again in a moment.",
      503,
      returnTo,
    ),
  failed: (returnTo) =>
    signInProblem("Sign-in didn't finish", "Start sign-in again to continue.", 400, returnTo),
}

/**
 * Marks the answer this router gives a path it does not own, so the Worker entry hands the path to
 * the app. A status cannot carry that meaning: a route may refuse on purpose, and serving a page at
 * 200 where a 404 was meant is how a webhook delivery gets recorded as delivered. The marker is
 * made on the first miss because Workers cannot generate random values at import time.
 */
let pageMiss: string | undefined

/** The header that carries `PAGE_MISS`, named so it reads plainly in a log. */
export const PAGE_MISS_HEADER = "x-vex-unrouted"

/** Whether this router did not own the request, and the app should answer it instead. */
export function pageMissed(response: Response): boolean {
  return response.headers.get(PAGE_MISS_HEADER) === pageMiss
}

/**
 * Server-owned web routes. The Worker serves the renderer for paths this router does not own.
 */
export const pages = new Hono<{ Bindings: Env }>()
  .route("/", workosRoutes(signInPages))
  .route("/", runnerDevicePages)
  .route("/", pluginVerifier)
  .get("/auth/landing-session", async (c) => {
    const origin = c.req.header("Origin")

    c.header("Cache-Control", "private, no-store")
    c.header("Vary", "Origin")

    if (!origin || !LANDING_ORIGINS.has(origin)) return c.body(null, 403)

    c.header("Access-Control-Allow-Origin", origin)
    c.header("Access-Control-Allow-Credentials", "true")

    if (c.req.header("Authorization") || !getCookie(c, WORKOS_SESSION_COOKIE))
      return c.body(null, 401)

    // The landing page only needs to know if the app would accept the browser's session.
    try {
      const session = await identifySession(c.req.raw, c.env)

      if (!session) return c.body(null, 401)

      setLandingHint(c, c.env.VEX_ORIGIN, session.tokenHash)

      return c.body(null, 204)
    } catch {
      console.error("Could not check the landing-page session")

      return c.body(null, 503)
    }
  })
  .route(
    "/",
    welcomeRoutes(welcomeDoorFor, (task, c) => c.executionCtx.waitUntil(task)),
  )
  .get("/download", (c) => c.redirect("/"))
  .get(
    VIEW_FRAME_PATH,
    () =>
      new Response(VIEW_FRAME_HTML, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": `${VIEW_CSP}; sandbox allow-scripts; frame-ancestors 'self'`,
          "Cache-Control": "no-store",
          "Referrer-Policy": "no-referrer",
        },
      }),
  )
  // The SDK's `error` text can come from the remote server, so it is never shown. Composio's
  // Connect Link lands here too, carrying `plugin=<toolkit>` and its own `status`, because a
  // browser cannot open the app's own Settings route and a page that exists can hand it back.
  .get("/server-connected", (c) => {
    const toolkit = c.req.query("plugin")
    const plugin = !isUndefined(toolkit)
    const failed = !isUndefined(c.req.query("error")) || c.req.query("status") === "failed"
    const heading = failed ? "Sign-in didn't finish" : plugin ? "Sign-in sent" : "Server connected"

    const message = failed
      ? plugin
        ? "Go back to Vex and start the plugin sign-in again from Settings → Plugins."
        : "Go back to Vex and connect the server again from Settings → Plugins."
      : plugin
        ? "Open Vex: the app turns Connected in Settings → Plugins once Composio reports the account."
        : "You can close this tab. Vex shows the server in Settings → Plugins."
    const surface = plugin ? c.req.query("surface") : undefined
    const fallbackToDesktop = !getCookie(c, WORKOS_SESSION_COOKIE)
    const desktop = surface === "desktop" || (surface !== "web" && fallbackToDesktop)
    const tab = plugin ? "" : "?tab=connectors"
    const browserSettings = plugin ? webPluginsPath(toolkit) : "/settings/mcp" + tab
    const settings = desktop ? MCP_SETTINGS_LINK + tab : browserSettings

    return page(
      heading,
      `<h1>${heading}</h1>
<p>${message}</p>
<a class="button" href="${escape(settings)}">Open Vex</a>
${desktop ? `<a class="link" href="${escape(browserSettings)}">Open in browser</a>${legacyLink(settings)}` : ""}`,
      200,
      desktop ? settings : undefined,
    )
  })
  // Hosted sign-in is the only way in: the app's own screen, the desktop app and MCP consent all
  // land on AuthKit.
  .get("/sign-in", (c) => signInRoute(c, signInPages))
  .notFound(() => {
    pageMiss ??= crypto.randomUUID()

    return new Response("Not found", { status: 404, headers: { [PAGE_MISS_HEADER]: pageMiss } })
  })
