import { isUndefined } from "@vex/core/utils/guards"
import { Hono } from "hono"

import { type SignInPages, signInRoute, workosRoutes } from "./workos"

/** Where the desktop app's installers are published. */
const DOWNLOAD_URL = "https://github.com/kunaaal13/kriyabot/releases/latest"

/** The desktop app's link scheme. */
const APP_SCHEME = "vex"

/** The scheme installs made before the rename registered; their links still open the same pages. */
const LEGACY_APP_SCHEME = "kriyabot"

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** The same app page under the scheme older installs registered. */
const legacyOf = (link: string) => link.replace(`${APP_SCHEME}://`, `${LEGACY_APP_SCHEME}://`)

/** The way back for a desktop app too old to know `vex://`, under a primary button. */
const legacyLink = (link: string) =>
  `<a class="link" href="${escape(legacyOf(link))}">Using an older version? Open in Kriya</a>`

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
  :root { color-scheme: light dark; --bg: #fff; --fg: #171717; --muted: #6b6b6b; --border: #e5e5e5; --primary: #171717; --on-primary: #fff; --danger: #b91c1c; }
  @media (prefers-color-scheme: dark) { :root { --bg: #101010; --fg: #ededed; --muted: #a0a0a0; --border: #2a2a2a; --primary: #ededed; --on-primary: #101010; --danger: #f87171; } }
  body { margin: 0; min-height: 100svh; display: grid; place-items: center; padding: 32px 16px; box-sizing: border-box; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, sans-serif; }
  main { width: 100%; max-width: 22rem; display: grid; gap: 12px; justify-items: center; text-align: center; }
  h1 { margin: 8px 0 0; font-size: 22px; line-height: 1.2; letter-spacing: -0.02em; }
  p { margin: 0; color: var(--muted); font-size: 14px; }
  .button { display: inline-block; margin-top: 8px; padding: 9px 16px; border: 0; border-radius: 8px; background: var(--primary); color: var(--on-primary); font: inherit; font-size: 14px; text-decoration: none; cursor: pointer; text-align: center; }
  .link { color: inherit; font-size: 14px; }
</style>
<main>
<svg width="56" height="56" viewBox="0 0 256 256" aria-hidden="true"><defs><linearGradient id="k" gradientUnits="userSpaceOnUse" x1="38.4" y1="256" x2="192" y2="0"><stop stop-color="#c74614"/><stop offset=".5" stop-color="#f2612d"/><stop offset="1" stop-color="#f58056"/></linearGradient></defs><path fill="url(#k)" fill-rule="evenodd" d="M48 98C40 66 54 34 78 30C100 26 114 44 116 62C126 36 152 24 174 34C196 44 202 68 198 94L218 78C232 68 244 86 232 102L204 134C202 156 194 172 182 184L194 204.78C202 218 184 226 172 216L152 196H106L88 216C78 228 58 218 66 204L76 184C56 170 44 150 44 128C26 132 14 118 18 102C22 90 36 90 48 98ZM92 98A16 16 0 1 0 92 130A16 16 0 1 0 92 98ZM152 94A16 16 0 1 0 152 126A16 16 0 1 0 152 94Z"/></svg>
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
 * Vex's few server pages, now that people use the desktop app: where to get it, sign-in for
 * people and for apps connecting over MCP (OAuth needs a browser page), and WorkOS's callback.
 */
export const pages = new Hono<{ Bindings: Env }>()
  .route("/", workosRoutes(signInPages))
  .get("/", (c) => c.redirect("/download"))
  .get("/download", () =>
    page(
      "Download",
      `<h1>Vex is a desktop app</h1>
<p>Download Vex for macOS or Linux, sign in, and your bots are there.</p>
<a class="button" href="${DOWNLOAD_URL}">Download Vex</a>`,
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
  // Hosted sign-in is the only way in: the desktop app and MCP consent both land on AuthKit.
  .get("/sign-in", (c) => signInRoute(c, signInPages))
  .notFound(() =>
    page(
      "Not found",
      `<h1>Nothing here</h1>
<p>Vex lives in the desktop app now.</p>
<a class="button" href="${DOWNLOAD_URL}">Download Vex</a>`,
      404,
    ),
  )
