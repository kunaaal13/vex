import {
  type ComposioConnectLink,
  ComposioConnectLink as ConnectLinkSchema,
  type ComposioSession,
  ComposioSession as SessionSchema,
  type ComposioSessionToolkitsPage,
  ComposioSessionToolkitsPage as SessionToolkitsPageSchema,
  type ComposioToolkitsPage,
  ComposioToolkitsPage as ToolkitsPageSchema,
} from "./schema"

/**
 * The requests the hub sends to Composio and the parsers for what comes back. Pure: the transport
 * lives in `@vex/server/plugins/composio`, so a test can check every shape without the service.
 *
 * The origin is pinned. Nothing reads a URL out of a Composio response and then dials it, except
 * the session's MCP endpoint, which must sit on this same origin because its headers carry the
 * project key (https://docs.composio.dev/docs/sessions-via-mcp).
 */

export const COMPOSIO_API_ORIGIN = "https://backend.composio.dev"

/** The REST version this module speaks (`/api/v3.1/...`). */
export const COMPOSIO_API_BASE = `${COMPOSIO_API_ORIGIN}/api/v3.1`

/** One request: a pinned URL, a method, and a JSON body for the calls that take one. */
export interface ComposioRequest {
  method: "GET" | "POST"
  url: string
  body: string | null
}

/**
 * True when a session's MCP endpoint is https on Composio's own origin. The project key travels
 * in a header, so any other host would be handed the key.
 */
export function isComposioMcpUrl(url: string): boolean {
  try {
    const parsed = new URL(url)

    return parsed.protocol === "https:" && parsed.origin === COMPOSIO_API_ORIGIN
  } catch {
    return false
  }
}

function post(path: string, body: object): ComposioRequest {
  return { method: "POST", url: `${COMPOSIO_API_BASE}${path}`, body: JSON.stringify(body) }
}

function get(path: string, query: Record<string, string> = {}): ComposioRequest {
  const search = new URLSearchParams(query).toString()

  return {
    method: "GET",
    url: `${COMPOSIO_API_BASE}${path}${search ? `?${search}` : ""}`,
    body: null,
  }
}

/**
 * `POST /tool_router/session` for one user, with `mcp: true` so the session serves its meta tools
 * over MCP. `user_id` must be the app's own immutable id for that person, never an email.
 */
export function sessionRequest(userId: string): ComposioRequest {
  return post("/tool_router/session", { user_id: userId, mcp: true })
}

/** `GET /tool_router/session/{id}/toolkits`: one page of a session's toolkits and their accounts. */
export function sessionToolkitsRequest(
  sessionId: string,
  options: {
    cursor?: string | undefined
    limit?: number | undefined
    search?: string | undefined
    connected?: boolean | undefined
  } = {},
): ComposioRequest {
  const query: Record<string, string> = {}
  const limit = options.limit ?? 50

  query.limit = String(limit)

  if (options.cursor) query.cursor = options.cursor

  if (options.search) query.search = options.search

  if (options.connected) query.is_connected = "true"

  return get(`/tool_router/session/${encodeURIComponent(sessionId)}/toolkits`, query)
}

/** `GET /toolkits`: the whole Composio catalog, for the browse surface before a session exists. */
export function catalogToolkitsRequest(
  options: { search?: string | undefined; limit?: number | undefined } = {},
): ComposioRequest {
  const query: Record<string, string> = { limit: String(options.limit ?? 100) }

  if (options.search) query.search = options.search

  return get("/toolkits", query)
}

/**
 * `POST /tool_router/session/{id}/link`: a Connect Link for one toolkit. The callback returns the
 * person to `callbackUrl` with `status` and `connected_account_id` appended.
 */
export function connectLinkRequest(
  sessionId: string,
  toolkit: string,
  callbackUrl: string,
): ComposioRequest {
  return post(`/tool_router/session/${encodeURIComponent(sessionId)}/link`, {
    toolkit,
    callback_url: callbackUrl,
  })
}

/** A session, or an error naming the field Composio left out. */
export function parseSession(payload: unknown): ComposioSession {
  return SessionSchema.parse(payload)
}

/** A page of catalog toolkits (the browse surface). */
export function parseToolkitsPage(payload: unknown): ComposioToolkitsPage {
  return ToolkitsPageSchema.parse(payload)
}

/** A page of a session's toolkits, each with its connection state. */
export function parseSessionToolkitsPage(payload: unknown): ComposioSessionToolkitsPage {
  return SessionToolkitsPageSchema.parse(payload)
}

/** A Connect Link, or an error naming the field Composio left out. */
export function parseConnectLink(payload: unknown): ComposioConnectLink {
  return ConnectLinkSchema.parse(payload)
}
