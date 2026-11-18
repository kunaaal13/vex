import { hasKey, isString, isUndefined } from "@vex/core/utils/guards"
import { secretsMatch } from "@vex/core/utils/hash"
import { createBetaAccount } from "@vex/server/auth/beta"
import { getAuth } from "@vex/server/auth/better-auth"
import {
  HANDOFF_COOKIE,
  HANDOFF_COOKIE_SECONDS,
  HANDOFF_CHALLENGE_COOKIE,
  HANDOFF_TOKEN_SECONDS,
  handoffKey,
  isHandoffNonce,
  newHandoffSecret,
} from "@vex/server/auth/desktop-handoff"
import { Hono } from "hono"
import { deleteCookie, getCookie, setCookie } from "hono/cookie"
import { z } from "zod"

/** Where the desktop app's installers are published. */
const DOWNLOAD_URL = "https://github.com/kunaaal13/kriyabot/releases/latest"

/** The desktop app's link scheme: `vex://invite/<code>` opens sign-up there. */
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

/**
 * One small page in Vex's look: the mark, a title, and the given body. `openLink` sends the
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
<title>${escape(title)} · Vex</title>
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
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy":
        "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'",
      "X-Frame-Options": "DENY",
    },
  })
}

/** Where Google sign-in hands the desktop app its one-time token (or the error). */
const SIGNED_IN_LINK = `${APP_SCHEME}://signed-in`

/** Better Auth's error codes for a Google sign-in that cannot make or find the account. */
const NO_ACCOUNT_ERRORS = new Set(["unable_to_create_user", "signup_disabled", "FORBIDDEN"])

/** Sends the browser back into the desktop app with `params`, with a button if it doesn't open. */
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

/** Only paths back into the MCP sign-in flow; anything else could send a signed-in user away. */
const SafeRedirect = z
  .string()
  .regex(/^\/oauth\/[A-Za-z0-9/_?=&%.+-]*$/)
  .catch("/download")

/** The sign-in form, for MCP clients' OAuth only; people sign in on the app's own screen. */
function signInForm(redirect: string, error: string | null): Response {
  const message = error ? `<p class="error" role="alert">${escape(error)}</p>` : ""

  return page(
    "Sign in",
    `<h1>Sign in to Vex</h1>
<p>An app is asking to connect to your Vex. Sign in to continue.</p>
${message}
<form method="post" action="/oauth/sign-in">
<input type="hidden" name="redirect" value="${escape(redirect)}">
<label>Email<input name="email" type="email" autocomplete="email" required></label>
<label>Password<input name="password" type="password" autocomplete="current-password" required></label>
<button class="button" type="submit">Sign in</button>
</form>`,
    error ? 401 : 200,
  )
}

/** Shorter than this and an access code is a guess rather than a gate. */
const BETA_CODE_MIN = 16

/** The deployment's access code, or null when the web beta's door is shut. */
function betaCode(env: { WEB_BETA_ACCESS_CODE?: string }): string | null {
  const code = env.WEB_BETA_ACCESS_CODE?.trim()

  return code && code.length >= BETA_CODE_MIN ? code : null
}

/** The name a beta account starts with, taken from the address it signed up with. */
function betaName(email: string): string {
  const words = (email.split("@")[0] ?? "").replace(/[._-]+/g, " ").trim()

  if (!words) return "Beta user"

  return words.replace(/\b\p{Ll}/gu, (letter) => letter.toUpperCase()).slice(0, 60)
}

/** One text field of a submitted form, or an empty string when it holds a file or nothing. */
function fieldOf(form: FormData, name: string): string {
  const value = form.get(name)

  return typeof value === "string" ? value : ""
}

/**
 * What the door says when it will not create an account. One message for every refusal, so the
 * answer never tells a caller whether an address already has one.
 */
const BETA_REFUSED =
  "This beta door only creates new accounts, so nothing was created for that address. If you already have a Vex account, write to hello@tryvex.cc and we will get you back in."

/**
 * Whether a form post may create an account. A browser reports where a request came from in
 * `Sec-Fetch-Site`, which a page cannot set: `same-origin` is this deployment's own page, `none` is
 * a typed or bookmarked navigation, and `cross-site` is somebody else's page, which is refused.
 * A request without the header is not a browser page at all, and what it carries is the access
 * code, which is its own credential.
 *
 * `Origin` is not consulted: this page's post reaches the Worker with `Origin: null` in Chrome,
 * and a proxy rewrote it in another run, so it is not what this check reads.
 */
function fromOwnPage(request: Request): boolean {
  const site = request.headers.get("sec-fetch-site")

  return site === null || site === "same-origin" || site === "none"
}

/** The web beta's way in: an email and the deployment's access code. */
function betaForm(error: string | null, email = ""): Response {
  const message = error ? `<p class="error" role="alert">${escape(error)}</p>` : ""

  return page(
    "Join the beta",
    `<h1>Create your Vex account</h1>
<p>Vex is in private beta. This page creates one account for the email you were invited with. Use that address and its access code.</p>
${message}
<form method="post" action="/beta">
<label>Email<input name="email" type="email" autocomplete="email" value="${escape(email)}" required></label>
<label>Access code<input name="code" type="text" autocomplete="off" spellcheck="false" autocapitalize="characters" required></label>
<button class="button" type="submit">Continue</button>
</form>`,
    error ? 401 : 200,
  )
}

/**
 * Vex's few server pages, now that people use the desktop app: where to get it, invite links
 * that open it, and sign-in for apps connecting over MCP (OAuth needs a browser page).
 */
export const pages = new Hono<{ Bindings: Env }>()
  // The web beta's way in until WorkOS sign-in lands: an email and the deployment's access code.
  // The code creates accounts; it never opens one. A returning person with no cookie signs in
  // through the app's own screen, which is why the refusal points there. Unset the code and the
  // door is not there at all.
  .get("/beta", (c) =>
    betaCode(c.env) ? betaForm(null) : page("Not found", "<h1>Nothing here</h1>", 404),
  )
  .post("/beta", async (c) => {
    const code = betaCode(c.env)

    if (!code) return page("Not found", "<h1>Nothing here</h1>", 404)

    // A post from another site never reaches the account it is trying to create.
    if (!fromOwnPage(c.req.raw)) return betaForm("Start again from the sign-in page.")

    const form = await c.req.formData()
    const email = fieldOf(form, "email").trim().toLowerCase()
    const supplied = fieldOf(form, "code")

    if (!z.email().safeParse(email).success) {
      return betaForm("That email does not look right.", email)
    }

    if (!(await secretsMatch(supplied, code))) {
      return betaForm("That access code is not right.", email)
    }

    const result = await createBetaAccount(c.env, { email, name: betaName(email) })

    if ("refused" in result) return betaForm(BETA_REFUSED, email)

    const headers = new Headers({ Location: "/" })

    for (const cookie of result.created.headers.getSetCookie()) headers.append("Set-Cookie", cookie)

    return new Response(null, { status: 303, headers })
  })
  // Any other method on the door: it is not a route, and a closed door stays closed.
  .all("/beta", (c) =>
    betaCode(c.env)
      ? betaForm("Start again from the sign-in page.")
      : page("Not found", "<h1>Nothing here</h1>", 404),
  )
  // Not one of this Worker's pages, which is how the app's own routes reach the page itself.
  .notFound(() => new Response(null, { status: 404, headers: { "x-vex-app-page": "1" } }))
  .get("/download", () =>
    page(
      "Download",
      `<h1>Vex is a desktop app</h1>
<p>Download Vex for macOS or Linux, sign in, and your bots are there.</p>
<a class="button" href="${DOWNLOAD_URL}">Download Vex</a>`,
    ),
  )
  .get("/invite/:code", (c) => {
    const code = c.req.param("code")
    const open = `${APP_SCHEME}://invite/${encodeURIComponent(code)}`

    return page(
      "You're invited",
      `<h1>You're invited to Vex</h1>
<p>Open the invite in Vex to create your account. Don't have it yet? Download it first, then come back to this link.</p>
<a class="button" href="${escape(open)}">Open in Vex</a>
${legacyLink(open)}
<a class="link" href="${DOWNLOAD_URL}">Download Vex</a>`,
    )
  })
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
  // "Continue with Google" in the desktop app opens this in the system browser: Better Auth's
  // state cookie must live in the browser that comes back from Google.
  .get("/desktop/google", async (c) => {
    const handoff = c.req.query("handoff")
    const challenge = c.req.query("challenge")

    if (!isHandoffNonce(handoff) || !challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
      return page(
        "Update Vex",
        `<h1>Update Vex</h1><p>Update the app to continue with Google.</p><a class="button" href="${DOWNLOAD_URL}">Download Vex</a>`,
        400,
      )
    }

    const response = await getAuth(c.env).api.signInSocial({
      body: {
        provider: "google",
        callbackURL: "/desktop/signed-in",
        errorCallbackURL: "/desktop/signed-in",
      },
      headers: c.req.raw.headers,
      asResponse: true,
    })
    const answer: unknown = await response.json().catch(() => null)
    const url = hasKey(answer, "url") && isString(answer.url) ? answer.url : null

    if (!response.ok || !url) {
      return backToApp("Google sign-in isn't available", "Sign in with your email instead.", {
        error: "unavailable",
      })
    }

    const headers = new Headers({ Location: url })

    for (const cookie of response.headers.getSetCookie()) headers.append("Set-Cookie", cookie)

    // The app's nonce rides along in this browser, so the finished sign-in can find the app.
    if (isHandoffNonce(handoff)) {
      setCookie(c, HANDOFF_COOKIE, handoff, {
        path: "/desktop",
        httpOnly: true,
        sameSite: "Lax",
        secure: new URL(c.req.url).protocol === "https:",
        maxAge: HANDOFF_COOKIE_SECONDS,
      })

      setCookie(c, HANDOFF_CHALLENGE_COOKIE, challenge, {
        path: "/desktop",
        httpOnly: true,
        sameSite: "Lax",
        secure: new URL(c.req.url).protocol === "https:",
        maxAge: HANDOFF_COOKIE_SECONDS,
      })

      for (const cookie of c.res.headers.getSetCookie()) headers.append("Set-Cookie", cookie)
    }

    return new Response(null, { status: 302, headers })
  })
  // Google comes back here signed in (a session cookie in this browser). The app gets a
  // three-minute, single-use token for that session, never the session itself.
  .get("/desktop/signed-in", async (c) => {
    const error = c.req.query("error")

    if (!isUndefined(error)) {
      const noAccount = NO_ACCOUNT_ERRORS.has(error)

      return backToApp(
        "Sign-in didn't finish",
        noAccount
          ? "There's no Vex account for that Google address yet. Ask for an invite."
          : "Go back to Vex and try again.",
        { error: noAccount ? "no-account" : "failed" },
      )
    }

    const handoff = getCookie(c, HANDOFF_COOKIE)
    const challenge = getCookie(c, HANDOFF_CHALLENGE_COOKIE)

    if (!isHandoffNonce(handoff) || !challenge || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) {
      return backToApp("Sign-in didn't finish", "Go back to Vex and try again.", {
        error: "failed",
      })
    }

    const issued = await getAuth(c.env)
      .api.generateOneTimeToken({ headers: c.req.raw.headers })
      .catch(() => null)

    if (!issued) {
      return backToApp("Sign-in didn't finish", "Go back to Vex and try again.", {
        error: "failed",
      })
    }

    deleteCookie(c, HANDOFF_COOKIE, { path: "/desktop" })
    deleteCookie(c, HANDOFF_CHALLENGE_COOKIE, { path: "/desktop" })
    const ticket = newHandoffSecret()

    await c.env.OAUTH_KV.put(
      handoffKey(ticket),
      JSON.stringify({ token: issued.token, challenge }),
      {
        expirationTtl: HANDOFF_TOKEN_SECONDS,
      },
    )

    const done = backToApp("Signed in", "You're signed in to Vex. You can close this tab.", {
      ticket,
      handoff,
    })

    for (const cookie of c.res.headers.getSetCookie()) done.headers.append("Set-Cookie", cookie)

    return done
  })
  .get("/oauth/sign-in", (c) => signInForm(SafeRedirect.parse(c.req.query("redirect")), null))
  .post("/oauth/sign-in", async (c) => {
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
