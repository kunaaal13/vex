import {
  type ComposioRequest,
  completeAuthRequest,
  connectLinkRequest,
  connectedAccountRequest,
  disconnectAccountRequest,
  isComposioMcpUrl,
  parseCompletedAuth,
  parseConnectLink,
  parseConnectedAccount,
  parseSession,
  parseSessionToolkitsPage,
  sessionRequest,
  sessionToolkitsRequest,
} from "@vex/core/plugins/composio"
import type {
  ComposioConnectLink,
  ComposioSession,
  ComposioSessionToolkit,
} from "@vex/core/plugins/schema"
import { hasKey, isError, isNonEmptyString } from "@vex/core/utils/guards"

import { readBoundedText } from "../lib/bounded-body"

/** Sends one request and hands back its response. Tests pass a fake; production passes `fetch`. */
export type ComposioTransport = (request: Request) => Promise<Response>

/** This Worker has no `COMPOSIO_API_KEY`, so no plugin exists and nothing tries to reach Composio. */
export class ComposioUnconfigured extends Error {
  constructor() {
    super("Plugins need a COMPOSIO_API_KEY on this deployment.")
  }
}

/** Composio answered, but not with what the call needs. The message is safe to show a person. */
export class ComposioRefused extends Error {}

/**
 * Composio has no such record. For a delete that already confirmed the account's identity, the
 * thing is gone, so the caller treats it as finished rather than as a failure.
 */
export class ComposioMissing extends ComposioRefused {}

/** How long one Composio REST call may take, body included. MCP streams are not bounded here. */
const COMPOSIO_TIMEOUT_MS = 20_000

/** The most of one REST answer read; a toolkit page is tens of kilobytes. */
const COMPOSIO_BYTE_LIMIT = 4 * 1024 * 1024

/** How many pages of a session's toolkits one read follows before it stops and returns what it has. */
const MAX_TOOLKIT_PAGES = 4

/** What a redirect is answered with: Vex never lets an answer move its key off the pinned origin. */
const REDIRECT_REFUSED =
  "Composio redirected the request, so Vex stopped rather than send its key to another host."

/** The project key from the Worker's secrets, or null when this deployment has none. */
export function composioKeyOf(env: unknown): string | null {
  if (!hasKey(env, "COMPOSIO_API_KEY")) return null

  const key = isNonEmptyString(env.COMPOSIO_API_KEY) ? env.COMPOSIO_API_KEY.trim() : ""

  return key.length > 0 ? key : null
}

/** The client this deployment's env allows, or null when it carries no `COMPOSIO_API_KEY`. */
export function composioClientOf(
  env: unknown,
  transport?: ComposioTransport,
): ComposioClient | null {
  const apiKey = composioKeyOf(env)

  return apiKey ? new ComposioClient({ apiKey, transport }) : null
}

/**
 * Talks to Composio's REST API for one deployment's project. The key stays in this object: it is
 * sent as `x-api-key` to the pinned origin, never appears in an error or a return value, and a
 * request that would leave that origin through a redirect is refused instead of followed.
 */
export class ComposioClient {
  private readonly apiKey: string
  private readonly transport: ComposioTransport

  constructor(deps: { apiKey: string; transport?: ComposioTransport | undefined }) {
    this.apiKey = deps.apiKey
    this.transport = deps.transport ?? ((request) => fetch(request))
  }

  /** Creates a session whose MCP endpoint serves the meta tools for one app user. */
  async session(userId: string): Promise<ComposioSession> {
    const session = parseSession(await this.json(sessionRequest(userId)))

    if (!isComposioMcpUrl(session.mcp.url)) {
      throw new ComposioRefused(
        "Composio answered with an MCP endpoint on another host, so Vex will not send its key there.",
      )
    }

    return session
  }

  /**
   * A session's toolkits with their connection state, over as many pages as
   * {@link MAX_TOOLKIT_PAGES} covers — 200 toolkits. Composio publishes over 1,800, so the unbounded
   * read is the screen's first pageful and a `search` is the one that reaches the rest: it filters
   * at the service, where the whole catalog is, rather than in the rows this read happened to get.
   */
  async toolkits(
    sessionId: string,
    search?: string,
    toolkitSlugs?: readonly string[],
  ): Promise<ComposioSessionToolkit[]> {
    const toolkits: ComposioSessionToolkit[] = []
    let cursor: string | undefined

    for (let page = 0; page < MAX_TOOLKIT_PAGES; page += 1) {
      const answer = parseSessionToolkitsPage(
        await this.json(
          sessionToolkitsRequest(sessionId, { cursor, limit: 50, search, toolkitSlugs }),
        ),
      )

      toolkits.push(...answer.items)

      if (!answer.next_cursor) break

      cursor = answer.next_cursor
    }

    return toolkits
  }

  /** Activates a deferred OAuth connection after Composio verifies its owner. */
  async completeAuth(userId: string, sessionUri: string) {
    return parseCompletedAuth(await this.json(completeAuthRequest(userId, sessionUri)))
  }

  /**
   * One connected account as Composio files it. The hub reads this to confirm an account is the
   * person's own before it deletes anything: the id alone is not proof of ownership.
   */
  async connectedAccount(accountId: string) {
    return parseConnectedAccount(await this.json(connectedAccountRequest(accountId)))
  }

  /**
   * Drops a connected account, and with it the app's access. Composio answers a delete with no body
   * to parse, so this only reads the status. A `404` is the caller's to interpret: an account that
   * is already gone is a finished disconnect, once its identity was confirmed.
   */
  async disconnectAccount(accountId: string): Promise<void> {
    await this.send(disconnectAccountRequest(accountId))
  }

  /** Authenticates an MCP transport request without handing it a credential to persist. */
  async fetchMcp(url: string | URL, init?: RequestInit): Promise<Response> {
    const target = String(url)

    if (!isComposioMcpUrl(target)) throw new ComposioRefused(REDIRECT_REFUSED)

    const request = new Request(target, { ...init, redirect: "manual" })

    request.headers.set("x-api-key", this.apiKey)

    const response = await this.transport(request)

    if (response.redirected || isRedirect(response.status))
      throw new ComposioRefused(REDIRECT_REFUSED)

    return response
  }

  /** A Connect Link for one toolkit, which the person opens to sign in or paste a key. */
  async connectLink(
    sessionId: string,
    toolkit: string,
    callbackUrl: string,
  ): Promise<ComposioConnectLink> {
    return parseConnectLink(await this.json(connectLinkRequest(sessionId, toolkit, callbackUrl)))
  }

  /** Sends one request and parses the JSON body, turning a refusal into a message it can show. */
  private async json(request: ComposioRequest): Promise<unknown> {
    const response = await this.send(request)

    let text: string

    try {
      text = await readBoundedText(response, COMPOSIO_BYTE_LIMIT)
    } catch {
      throw new ComposioRefused("Composio's answer was too large or cut off.")
    }

    try {
      return JSON.parse(text)
    } catch {
      throw new ComposioRefused("Composio answered with something that is not JSON.")
    }
  }

  /**
   * Sends one request and hands back the response once it is a `2xx` on the pinned origin. The
   * status is all a delete has to offer, so the body is left to the caller to read or ignore.
   */
  private async send(request: ComposioRequest): Promise<Response> {
    const response = await this.transport(
      new Request(request.url, {
        method: request.method,
        headers: {
          Accept: "application/json",
          "x-api-key": this.apiKey,
          ...(request.body ? { "Content-Type": "application/json" } : {}),
        },
        ...(request.body ? { body: request.body } : {}),
        redirect: "manual",
        signal: AbortSignal.timeout(COMPOSIO_TIMEOUT_MS),
      }),
    ).catch((cause: unknown) => {
      if (isError(cause) && cause.name === "TimeoutError") {
        throw new ComposioRefused("Composio did not answer in time. Try again.")
      }

      throw cause
    })

    if (response.redirected || isRedirect(response.status)) {
      throw new ComposioRefused(REDIRECT_REFUSED)
    }

    if (!response.ok) {
      if (response.status === 404) throw new ComposioMissing("Composio has no such record.")

      throw new ComposioRefused(`Composio answered ${response.status}.`)
    }

    return response
  }
}

/** True for a `3xx`, the one status family that would move a request somewhere else. */
function isRedirect(status: number): boolean {
  return status >= 300 && status < 400
}
