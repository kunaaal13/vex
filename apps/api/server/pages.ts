import { vexMarkSvg } from "@vex/core/brand/mark"
import { isUndefined } from "@vex/core/utils/guards"
import { Hono } from "hono"

import { type SignInPages, signInRoute, workosRoutes } from "./workos"

/** Where people ask for the app: there is no public build to download yet. */
const WAITLIST_URL = "https://tryvex.cc"

/** The desktop app's link scheme. */
const APP_SCHEME = "vex"

/** The scheme installs made before the rename registered; their links still open the same pages. */
const LEGACY_APP_SCHEME = "kriyabot"

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** The same app page under the scheme older installs registered. */
const legacyOf = (link: string) => link.replace(`${APP_SCHEME}://`, `${LEGACY_APP_SCHEME}://`)

/** The way back for a desktop app too old to know `vex://`, under a primary button. */
const legacyLink = (link: string) =>
  `<a class="link" href="${escape(legacyOf(link))}">Using an older version? Open it anyway</a>`

/** Where a finished MCP server sign-in lands in the app: Settings → Connectors. */
const MCP_SETTINGS_LINK = `${APP_SCHEME}://settings/mcp`

/** Where sign-in hands the desktop app its ticket, or the reason it stopped. */
const SIGNED_IN_LINK = `${APP_SCHEME}://signed-in`

/**
 * One small page in Vex's look: the mark, a title, and the given body. `openLink` sends the
 * browser on to that link once the page shows (the desktop app's scheme).
 */
function page(
  title: string,
  body: string,
  status: 200 | 400 | 401 | 404 | 503 = 200,
  openLink?: string,
): Response {
  const refresh = openLink ? `<meta http-equiv="refresh" content="0;url=${escape(openLink)}">` : ""

  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${refresh}
<title>${escape(title)} · Vex</title>
<style>
  /* The desktop app's own tokens (apps/desktop/src/renderer/app/styles/index.css), so a page in
     the browser is the same sheet as the window it sends you back to. */
  :root { color-scheme: light dark; --bg: #f7f7f7; --fg: #2e2e2e; --muted: #5a5a5a; --border: #d3d3d3; --primary: #2e2e2e; --on-primary: #f7f7f7; --danger: #b42318; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0a0a0a; --fg: #f2f2f2; --muted: #9a9a9a; --border: #2b2b2b; --primary: #f2f2f2; --on-primary: #0a0a0a; --danger: #f2706b; } }
  body { margin: 0; min-height: 100svh; display: grid; place-items: center; padding: 32px 16px; box-sizing: border-box; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, sans-serif; }
  main { width: 100%; max-width: 22rem; display: grid; gap: 12px; justify-items: center; text-align: center; }
  h1 { margin: 8px 0 0; font-size: 22px; line-height: 1.2; letter-spacing: -0.02em; }
  p { margin: 0; color: var(--muted); font-size: 14px; }
  .button { display: inline-block; margin-top: 8px; padding: 9px 16px; border: 0; border-radius: 8px; background: var(--primary); color: var(--on-primary); font: inherit; font-size: 14px; text-decoration: none; cursor: pointer; text-align: center; }
  .link { color: inherit; font-size: 14px; }
</style>
<main>
${vexMarkSvg(56)}
${body}
</main>
</html>`

  return new Response(html, {
    status,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
      "X-Frame-Options": "DENY",
    },
  })
}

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

const signInPages: SignInPages = {
  finishDesktop: (params) =>
    params.ticket
      ? backToApp("Signed in", "You can close this tab.", params)
      : backToApp("Sign-in didn't finish", "Go back to Vex and try again.", params),
  finishBrowser: () =>
    page(
      "Signed in",
      `<h1>Signed in to Vex</h1><a class="button" href="${SIGNED_IN_LINK}">Open Vex</a>`,
    ),
  unavailable: () =>
    page(
      "Sign-in is unavailable",
      `<h1>Sign-in is unavailable</h1><p>Vex could not reach the sign-in service. Try again in a moment.</p><a class="button" href="/sign-in">Try again</a>`,
      503,
    ),
  failed: () =>
    page(
      "Sign-in didn't finish",
      `<h1>Sign-in didn't finish</h1><p>Open Vex or start sign-in again.</p><a class="button" href="/sign-in">Try again</a>`,
      400,
    ),
}

/**
 * Marks the answer this router gives a path it does not own, so the Worker entry hands the path to
 * the app. A status cannot carry that meaning: a route may refuse on purpose, and serving a page at
 * 200 where a 404 was meant is how a webhook delivery gets recorded as delivered. The marker is
 * made once per isolate and never leaves this module, so no route can produce it, on purpose or by
 * copying a header through.
 */
const PAGE_MISS = crypto.randomUUID()

/** The header that carries `PAGE_MISS`, named so it reads plainly in a log. */
export const PAGE_MISS_HEADER = "x-vex-unrouted"

/** Whether this router did not own the request, and the app should answer it instead. */
export function pageMissed(response: Response): boolean {
  return response.headers.get(PAGE_MISS_HEADER) === PAGE_MISS
}

/**
 * Vex's few server pages: where to get the desktop app, sign-in for people and for apps connecting
 * over MCP (OAuth needs a browser page), and WorkOS's callback. The Worker entry sends every path
 * this router answers with `PAGE_MISS_HEADER` to the built page, so a route here is a route the
 * page does not have.
 */
export const pages = new Hono<{ Bindings: Env }>()
  .route("/", workosRoutes(signInPages))
  .get("/download", () =>
    page(
      "Download",
      `<h1>Vex is a desktop app</h1>
<p>There is no public build yet. Join the waitlist and we will send you the app.</p>
<a class="button" href="${WAITLIST_URL}">Join the waitlist</a>
<p>Invited already? Open the invitation in your email to set up your account.</p>`,
    ),
  )
  // The UserHub's MCP OAuth callback lands here, then hands the user back to the desktop app.
  // The SDK's `error` text can come from the remote server, so it is never shown.
  .get("/server-connected", (c) => {
    const failed = !isUndefined(c.req.query("error"))
    const heading = failed ? "Sign-in didn't finish" : "Server connected"

    const message = failed
      ? "Go back to Vex and connect the server again from Settings → Connectors."
      : "You can close this tab. Vex shows the server in Settings → Connectors."

    return page(
      heading,
      `<h1>${heading}</h1>
<p>${message}</p>
<a class="button" href="${escape(MCP_SETTINGS_LINK)}">Open Vex</a>
${legacyLink(MCP_SETTINGS_LINK)}`,
      200,
      MCP_SETTINGS_LINK,
    )
  })
  // Hosted sign-in is the only way in: the app's own screen, the desktop app and MCP consent all
  // land on AuthKit.
  .get("/sign-in", (c) => signInRoute(c, signInPages))
  .notFound(
    () => new Response("Not found", { status: 404, headers: { [PAGE_MISS_HEADER]: PAGE_MISS } }),
  )
