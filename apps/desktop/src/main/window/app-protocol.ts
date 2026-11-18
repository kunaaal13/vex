import { existsSync, statSync } from "node:fs"
import { extname, join, normalize, relative } from "node:path"
import { pathToFileURL } from "node:url"

import { VIEW_CSP, VIEW_FRAME_HTML, VIEW_FRAME_PATH } from "@vex/core/attachments/view-frame"
import { errorMessage } from "@vex/core/shared/errors"
import type { RunnerLog } from "@vex/runner/log"
import { net, protocol, type Session, session } from "electron"
import { z } from "zod"

import type { SessionToken } from "../credentials/session-token"
import { pageCsp } from "./csp"
import { provesLaunch } from "./launch-proof"
import { ORIGIN_MIGRATION_PATH } from "./origin-storage"
import { unreachablePageHtml } from "./unreachable-page"
import {
  API_PATH,
  devServerUrl,
  isPageHost,
  LAUNCH_CHALLENGE_HEADER,
  LAUNCH_PROOF_HEADER,
  LEGACY_PAGE_HOST,
  PAGE_ORIGIN,
  PAGE_SCHEME,
} from "./urls"

/** Request headers the API proxy passes on from the page. */
const FORWARDED_HEADERS = ["Accept", "Accept-Language", "Content-Type", "If-None-Match", "Range"]

/** What the protocol handler needs from the app around it. */
export interface PageProtocolOptions {
  /** Vex's API origin: `/api/*` is passed through to it. */
  apiOrigin: string
  /** The built page (`dist/renderer`), when packaged or built. */
  pageDir: string
  /** The Vite dev server, in development: everything but `/api` comes from it. */
  devServer: string | null
  /** The key only this launch's dev server knows, proving a response came from it. */
  devKey: string | null
  token: SessionToken
  /** `X-Kriyabot-Client`, so the API can turn away an app too old for it. */
  client: string
  log: RunnerLog
}

/**
 * Registers `app://` as a standard, secure scheme with fetch and CORS, so the page behaves like
 * an `https` site (storage, workers, `fetch`). Must run before the app is ready.
 */
export function registerPageScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: PAGE_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        codeCache: true,
      },
    },
  ])
}

/** A file of the built page, or null when the path would leave its folder or does not exist. */
function pageFile(pageDir: string, pathname: string): string | null {
  const file = normalize(join(pageDir, decodeURIComponent(pathname)))
  const inside = relative(pageDir, file)

  if (inside.startsWith("..")) return null

  return existsSync(file) && statSync(file).isFile() ? file : null
}

/** Whether a request is for the window's own document rather than one of its subresources. */
function wantsPage(request: Request, url: URL): boolean {
  if (url.pathname.startsWith(API_PATH)) return false

  const accept = request.headers.get("Accept") ?? ""

  return accept.includes("text/html")
}

/**
 * Vex's own failure page, for a page request that could not be answered with a page. Whatever the
 * dev server did answer would otherwise be the window's whole content, drawn as raw text.
 */
function unreachablePage(detail: string): Response {
  return new Response(unreachablePageHtml({ detail }), {
    status: 503,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'",
    },
  })
}

/** The built page's response for a path: the file, or `index.html` for the app's routes. */
async function servePage(options: PageProtocolOptions, url: URL): Promise<Response> {
  const file = pageFile(options.pageDir, url.pathname)

  // A path with an extension that is not there is a missing asset, not a route.
  if (!file && extname(url.pathname)) return new Response("Not found", { status: 404 })

  const target = file ?? join(options.pageDir, "index.html")
  const response = await net.fetch(pathToFileURL(target).toString())

  if (!target.endsWith(".html")) return response

  const headers = new Headers(response.headers)

  headers.set("Content-Type", "text/html; charset=utf-8")
  headers.set("Content-Security-Policy", pageCsp({ apiOrigin: options.apiOrigin, devServer: null }))

  return new Response(response.body, { status: 200, headers })
}

/** In development: the Vite dev server's answer, with the dev page's looser policy on HTML. */
async function serveDev(
  options: PageProtocolOptions,
  devServer: string,
  request: Request,
  url: URL,
) {
  const { devKey } = options

  // No key means no dev server to trust: a launch that skipped `scripts/dev.ts` has nothing to
  // prove against, so its requests are refused rather than forwarded to whatever is on the port.
  if (!devKey) {
    options.log.error(
      `${url.pathname}: ${devServer} was given as the page server with no launch key`,
    )

    if (!wantsPage(request, url)) return new Response(null, { status: 502 })

    return unreachablePage(
      `The page did not load: Vex was started with ${devServer} but without the key its dev server proves itself with. Start it with bun run desktop.`,
    )
  }

  // A fresh challenge per request: only the server this launch started can answer it, because it
  // holds the key. Whoever takes the port once Vite lets it go cannot pass its own page off as
  // the app's, which the window would load with the app's origin and its bridge.
  const challenge = crypto.randomUUID()
  const response = await net.fetch(devServerUrl(devServer, url.pathname, url.search), {
    redirect: "error",
    // The proof belongs to this challenge, so a cached response would carry an older one.
    cache: "no-store",
    headers: { [LAUNCH_CHALLENGE_HEADER]: challenge },
  })

  const proved = provesLaunch(devKey, challenge, response.headers.get(LAUNCH_PROOF_HEADER))

  const headers = new Headers(response.headers)

  headers.delete(LAUNCH_PROOF_HEADER)

  if (!proved) {
    options.log.error(`${url.pathname}: ${devServer} is not this launch's dev server`)

    if (!wantsPage(request, url)) return new Response(null, { status: 502 })

    return unreachablePage(`The page did not load: another server is answering on ${devServer}.`)
  }

  const page = response.headers.get("Content-Type")?.includes("text/html") ?? false

  if (page)
    headers.set("Content-Security-Policy", pageCsp({ apiOrigin: options.apiOrigin, devServer }))

  // A subresource is passed on whatever it is, without the proof. The window's own page answered
  // with anything else is the dev server failing to serve it: Vite's hot-reload socket replies 426
  // "Upgrade Required" to every request that is not a socket, and that body would fill the window.
  if (!page && wantsPage(request, url)) {
    options.log.error(`${url.pathname}: the dev server answered ${response.status}, not a page`)

    return unreachablePage(
      `The page did not load: ${devServer} answered ${response.status} instead of the page.`,
    )
  }

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  })
}

/**
 * `/api/*` from the page, passed to Vex with the session token and the client version. The
 * token a sign-in returns (`set-auth-token`) is kept here and never reaches the page; cookies are
 * neither sent nor kept. Sign-out forgets the token.
 */
async function proxyApi(options: PageProtocolOptions, request: Request, url: URL) {
  const headers = new Headers()
  const token = options.token.get()

  // Only what Vex needs; the page's own Host, cookies and fetch metadata stay behind.
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name)

    if (value) headers.set(name, value)
  }

  if (token) headers.set("Authorization", `Bearer ${token}`)

  const hasBody = request.method !== "GET" && request.method !== "HEAD"

  // The API session adds the client version and Origin (`signApiRequests`).
  const init: RequestInit = {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    credentials: "omit",
    redirect: "manual",
  }

  // Streams the upload instead of buffering it.
  if (hasBody) init.duplex = "half"

  const response = await apiSession().fetch(
    new URL(url.pathname + url.search, options.apiOrigin).toString(),
    init,
  )

  const issued = response.headers.get("set-auth-token")

  if (issued) options.token.set(issued)

  // A 401 anywhere but the sign-in calls themselves means the credential is gone.
  const signingIn = url.pathname === `${API_PATH}desktop/handoff`
  const ended =
    url.pathname === `${API_PATH}auth/sign-out` &&
    response.ok &&
    (await response
      .clone()
      .json()
      .then(
        (body) => z.object({ signedOut: z.boolean() }).safeParse(body).data?.signedOut,
        () => false,
      ))

  if (ended || (response.status === 401 && !signingIn)) options.token.clearIf(token)

  const out = new Headers(response.headers)

  out.delete("set-auth-token")
  out.delete("Set-Cookie")

  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: out,
  })
}

/**
 * Serves `app://vex`: the page (built files, or the dev server in development) and `/api`,
 * proxied to Vex. The page and its API calls share one origin, so there is no CORS and images
 * of attachments load with the session.
 *
 * The pre-rename host `app://kriyabot` is served too, and only so a hidden document can be opened
 * there to carry its localStorage across (see `origin-storage.ts`).
 */
export function handlePageProtocol(options: PageProtocolOptions): void {
  protocol.handle(PAGE_SCHEME, async (request) => {
    const url = new URL(request.url)

    // The pre-rename host answers one path only: the hidden document the storage carry-over
    // reads. It must not serve the app or the API proxy, or a second fully privileged origin
    // would stay alive for no reason.
    if (url.host === LEGACY_PAGE_HOST && url.pathname !== ORIGIN_MIGRATION_PATH) {
      return new Response("Not found", { status: 404 })
    }

    if (!isPageHost(url.host)) return new Response("Not found", { status: 404 })

    // Bot views get their own document and policy, not the app page's (see `VIEW_FRAME_PATH`).
    // The hidden document `origin-storage.ts` opens at the pre-rename host. It renders nothing:
    // it exists so that origin's localStorage can be read and carried to the new one.
    if (url.pathname === ORIGIN_MIGRATION_PATH) {
      return new Response("<!doctype html><title>Vex</title>", {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      })
    }

    if (url.pathname === VIEW_FRAME_PATH) {
      return new Response(VIEW_FRAME_HTML, {
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Content-Security-Policy": VIEW_CSP,
          "Cache-Control": "no-store",
        },
      })
    }

    try {
      if (url.pathname.startsWith(API_PATH)) return await proxyApi(options, request, url)

      if (options.devServer) return await serveDev(options, options.devServer, request, url)

      return await servePage(options, url)
    } catch (cause) {
      options.log.error(`${url.pathname}: ${errorMessage(cause, "request failed")}`)

      if (wantsPage(request, url)) {
        return unreachablePage(
          `The page did not load: ${errorMessage(cause, "the request failed")}.`,
        )
      }

      return new Response(JSON.stringify({ error: "Vex could not be reached. Try again." }), {
        status: 502,
        headers: { "Content-Type": "application/json" },
      })
    }
  })
}

/**
 * The session the API proxy fetches through: in memory, so nothing it sees is kept on disk, and
 * apart from the page's, so its request hook touches only proxied calls.
 */
function apiSession(): Session {
  return session.fromPartition("kriyabot-api")
}

/** Adds the session token, client version and (optionally) the page's Origin to a request. */
function signRequests(
  target: Session,
  urls: string[],
  options: PageProtocolOptions,
  origin: boolean,
) {
  target.webRequest.onBeforeSendHeaders({ urls }, (details, callback) => {
    const requestHeaders = { ...details.requestHeaders }

    requestHeaders["X-Kriyabot-Client"] = options.client

    // Proxied requests already carry the exact token captured before fetch. Socket requests
    // have no proxy, so they take the current token here.
    if (!origin) {
      const token = options.token.get()

      if (token) requestHeaders["Authorization"] = `Bearer ${token}`
    }

    // Chromium sends no usable Origin from a custom scheme (and `fetch` may not set one), yet
    // the Worker's CSRF check reads it; every proxied request is the app's own page.
    if (origin) requestHeaders["Origin"] = PAGE_ORIGIN

    callback({ requestHeaders })
  })
}

/**
 * Signs what goes to Vex: proxied API calls (through the API session), and the agents sockets'
 * handshakes, which go straight from the page (WebSockets cannot pass through the protocol
 * handler).
 */
export function signApiRequests(pageSession: Session, options: PageProtocolOptions): void {
  const { protocol: scheme, host } = new URL(options.apiOrigin)
  const socketScheme = scheme === "https:" ? "wss" : "ws"

  signRequests(apiSession(), [`${options.apiOrigin}/api/*`], options, true)
  signRequests(pageSession, [`${socketScheme}://${host}/agents/*`], options, false)
}
