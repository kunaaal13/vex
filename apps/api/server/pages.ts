import { isUndefined } from "@vex/core/utils/guards"
import { Hono } from "hono"

import { escape, page } from "./page"
import { welcomeDoorFor, welcomeRoutes } from "./welcome"
import { type SignInPages, signInRoute, workosRoutes } from "./workos"

/** Where people ask for the app: there is no public build to download yet. */
const WAITLIST_URL = "https://tryvex.cc"

/** The desktop app's link scheme. */
const APP_SCHEME = "vex"

/** The scheme installs made before the rename registered; their links still open the same pages. */
const LEGACY_APP_SCHEME = "kriyabot"

/** The same app page under the scheme older installs registered. */
const legacyOf = (link: string) => link.replace(`${APP_SCHEME}://`, `${LEGACY_APP_SCHEME}://`)

/** The way back for a desktop app too old to know `vex://`, under a primary button. */
const legacyLink = (link: string) =>
  `<a class="link" href="${escape(legacyOf(link))}">Using an older version? Open it anyway</a>`

/** Where a finished MCP server sign-in lands in the app: Settings → Connectors. */
const MCP_SETTINGS_LINK = `${APP_SCHEME}://settings/mcp`

/** Where sign-in hands the desktop app its ticket, or the reason it stopped. */
const SIGNED_IN_LINK = `${APP_SCHEME}://signed-in`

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
  .route("/", welcomeRoutes(welcomeDoorFor))
  .get("/", (c) => c.redirect("/download"))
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
  // Hosted sign-in is the only way in: the desktop app and MCP consent both land on AuthKit.
  .get("/sign-in", (c) => signInRoute(c, signInPages))
  .notFound(() =>
    page(
      "Not found",
      `<h1>Nothing here</h1>
<p>Vex lives in the desktop app now.</p>
<a class="button" href="${WAITLIST_URL}">Join the waitlist</a>
<p>Invited already? Open the invitation in your email to set up your account.</p>`,
      404,
    ),
  )
