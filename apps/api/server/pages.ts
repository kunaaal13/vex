import { getAuth } from "@kriyabot/auth/better-auth"
import { isString, isUndefined } from "@kriyabot/shared/guards"
import { Hono } from "hono"
import { z } from "zod"

/** Where the desktop app's installers are published. */
const DOWNLOAD_URL = "https://github.com/kunaaal13/kriyabot/releases/latest"

/** The desktop app's link scheme: `kriyabot://invite/<code>` opens sign-up there. */
const APP_SCHEME = "kriyabot"

const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`)

/** Where a finished MCP server sign-in lands in the app: Settings → MCP servers. */
const MCP_SETTINGS_LINK = `${APP_SCHEME}://settings/mcp`

/**
 * One small page in Kriya's look: the mark, a title, and the given body. `openLink` sends the
 * browser on to that link once the page shows (the desktop app's scheme).
 */
function page(
  title: string,
  body: string,
  status: 200 | 400 | 401 | 404 = 200,
  openLink?: string,
): Response {
  const refresh = openLink ? `<meta http-equiv="refresh" content="0;url=${escape(openLink)}">` : ""

  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${refresh}
<title>${escape(title)} · Kriya</title>
<style>
  :root { color-scheme: light dark; --bg: #fff; --fg: #171717; --muted: #6b6b6b; --border: #e5e5e5; --primary: #171717; --on-primary: #fff; --danger: #b91c1c; }
  @media (prefers-color-scheme: dark) { :root { --bg: #101010; --fg: #ededed; --muted: #a0a0a0; --border: #2a2a2a; --primary: #ededed; --on-primary: #101010; --danger: #f87171; } }
  body { margin: 0; min-height: 100svh; display: grid; place-items: center; padding: 32px 16px; box-sizing: border-box; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, sans-serif; }
  main { width: 100%; max-width: 22rem; display: grid; gap: 12px; justify-items: center; text-align: center; }
  h1 { margin: 8px 0 0; font-size: 22px; line-height: 1.2; letter-spacing: -0.02em; }
  p { margin: 0; color: var(--muted); font-size: 14px; }
  form { width: 100%; display: grid; gap: 10px; text-align: left; margin-top: 8px; }
  label { display: grid; gap: 4px; font-size: 14px; }
  input { font: inherit; padding: 8px 10px; border: 1px solid var(--border); border-radius: 8px; background: transparent; color: inherit; }
  .button { display: inline-block; margin-top: 8px; padding: 9px 16px; border: 0; border-radius: 8px; background: var(--primary); color: var(--on-primary); font: inherit; font-size: 14px; text-decoration: none; cursor: pointer; text-align: center; }
  .link { color: inherit; font-size: 14px; }
  .error { color: var(--danger); }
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
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
      "X-Frame-Options": "DENY",
    },
  })
}

/** Only paths back into the MCP sign-in flow; anything else could send a signed-in user away. */
const SafeRedirect = z
  .string()
  .regex(/^\/oauth\/[A-Za-z0-9/_?=&%.+-]*$/)
  .catch("/download")

/** The sign-in form, for MCP clients' OAuth only; people use the desktop app. */
function signInForm(redirect: string, error: string | null): Response {
  const message = error ? `<p class="error" role="alert">${escape(error)}</p>` : ""

  return page(
    "Sign in",
    `<h1>Sign in to Kriya</h1>
<p>An app is asking to connect to your Kriya. Sign in to continue.</p>
${message}
<form method="post" action="/sign-in">
<input type="hidden" name="redirect" value="${escape(redirect)}">
<label>Email<input name="email" type="email" autocomplete="email" required></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button class="button" type="submit">Sign in</button>
</form>`,
    error ? 401 : 200,
  )
}

/**
 * Kriya's few server pages, now that people use the desktop app: where to get it, invite links
 * that open it, and sign-in for apps connecting over MCP (OAuth needs a browser page).
 */
export const pages = new Hono<{ Bindings: Env }>()
  .get("/", (c) => c.redirect("/download"))
  .get("/download", () =>
    page(
      "Download",
      `<h1>Kriya is a desktop app</h1>
<p>Download Kriyabot for macOS or Linux, sign in, and your bots are there.</p>
<a class="button" href="${DOWNLOAD_URL}">Download Kriyabot</a>`,
    ),
  )
  .get("/invite/:code", (c) => {
    const code = c.req.param("code")
    const open = `${APP_SCHEME}://invite/${encodeURIComponent(code)}`

    return page(
      "You're invited",
      `<h1>You're invited to Kriya</h1>
<p>Open the invite in Kriyabot to create your account. Don't have it yet? Download it first, then come back to this link.</p>
<a class="button" href="${escape(open)}">Open in Kriyabot</a>
<a class="link" href="${DOWNLOAD_URL}">Download Kriyabot</a>`,
    )
  })
  // The UserHub's MCP OAuth callback lands here, then hands the user back to the desktop app.
  // The SDK's `error` text can come from the remote server, so it is never shown.
  .get("/server-connected", (c) => {
    const failed = !isUndefined(c.req.query("error"))
    const heading = failed ? "Sign-in didn't finish" : "Server connected"

    const message = failed
      ? "Go back to Kriyabot and connect the server again from Settings → MCP servers."
      : "You can close this tab. Kriyabot shows the server in Settings → MCP servers."

    return page(
      heading,
      `<h1>${heading}</h1>
<p>${message}</p>
<a class="button" href="${escape(MCP_SETTINGS_LINK)}">Open Kriyabot</a>`,
      200,
      MCP_SETTINGS_LINK,
    )
  })
  .get("/sign-in", (c) => signInForm(SafeRedirect.parse(c.req.query("redirect")), null))
  .post("/sign-in", async (c) => {
    const form = await c.req.formData()
    const redirect = SafeRedirect.parse(form.get("redirect"))
    const email = form.get("email")
    const password = form.get("password")

    if (!isString(email) || !isString(password)) {
      return signInForm(redirect, "Enter your email and password.")
    }

    const response = await getAuth(c.env).api.signInEmail({
      body: { email, password },
      headers: c.req.raw.headers,
      asResponse: true,
    })

    if (!response.ok) return signInForm(redirect, "That email and password don't match.")

    // The session cookie Better Auth set, carried on the way back into the OAuth flow.
    const headers = new Headers({ Location: redirect })

    for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie)

    return new Response(null, { status: 302, headers })
  })
  .notFound(() =>
    page(
      "Not found",
      `<h1>Nothing here</h1>
<p>Kriya lives in the desktop app now.</p>
<a class="button" href="${DOWNLOAD_URL}">Download Kriyabot</a>`,
      404,
    ),
  )
