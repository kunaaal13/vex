import { z } from "zod"

import {
  type ComposioConnectLink,
  ComposioConnectLink as ConnectLinkSchema,
  type ComposioSession,
  ComposioSession as SessionSchema,
  type ComposioSessionToolkitsPage,
  ComposioSessionToolkitsPage as SessionToolkitsPageSchema,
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
  method: "DELETE" | "GET" | "POST"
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

function remove(path: string): ComposioRequest {
  return { method: "DELETE", url: `${COMPOSIO_API_BASE}${path}`, body: null }
}

/**
 * `POST /tool_router/session` for one user. The REST API always returns the MCP endpoint.
 * `user_id` must be the app's own immutable id for that person.
 */
export function sessionRequest(userId: string): ComposioRequest {
  return post("/tool_router/session", {
    user_id: userId,
    workbench: { enable: false },
    instant: false,
  })
}

/**
 * `GET /tool_router/session/{id}/toolkits`: one page of a session's toolkits and their accounts.
 * `toolkitSlugs` is the service's own filter, which the caller still matches exactly by code: it
 * narrows the page, it does not promise the slug comes back alone.
 */
export function sessionToolkitsRequest(
  sessionId: string,
  options: {
    cursor?: string | undefined
    limit?: number | undefined
    search?: string | undefined
    toolkitSlugs?: readonly string[] | undefined
    connected?: boolean | undefined
  } = {},
): ComposioRequest {
  const query: Record<string, string> = {}
  const limit = options.limit ?? 50

  query.limit = String(limit)

  if (options.cursor) query.cursor = options.cursor

  if (options.search) query.search = options.search

  if (options.toolkitSlugs?.length) query.toolkit_slugs = options.toolkitSlugs.join(",")

  if (options.connected) query.is_connected = "true"

  return get(`/tool_router/session/${encodeURIComponent(sessionId)}/toolkits`, query)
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

/** Redeems a deferred OAuth callback for the user authenticated by Vex. */
export function completeAuthRequest(userId: string, sessionUri: string): ComposioRequest {
  return post("/connected_accounts/complete_auth", {
    user_id: userId,
    session_uri: sessionUri,
  })
}

/** The account and toolkit Composio activated after checking the user's identity. */
export function parseCompletedAuth(payload: unknown) {
  return z
    .object({
      connected_account_id: z.string().regex(/^ca_[A-Za-z0-9_-]{1,128}$/),
      toolkit_slug: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
    })
    .parse(payload)
}

/**
 * `GET /connected_accounts/{id}`: one account as Composio files it, including the `user_id` it is
 * held under. The hub reads it to confirm an account is this person's before deleting it.
 */
export function connectedAccountRequest(accountId: string): ComposioRequest {
  return get(`/connected_accounts/${encodeURIComponent(accountId)}`)
}

/** `DELETE /connected_accounts/{id}`: drops the account, and the app's access with it. */
export function disconnectAccountRequest(accountId: string): ComposioRequest {
  return remove(`/connected_accounts/${encodeURIComponent(accountId)}`)
}

/** A session, or an error naming the field Composio left out. */
export function parseSession(payload: unknown): ComposioSession {
  return SessionSchema.parse(payload)
}

/** A page of a session's toolkits, each with its connection state. */
export function parseSessionToolkitsPage(payload: unknown): ComposioSessionToolkitsPage {
  return SessionToolkitsPageSchema.parse(payload)
}

/** A Connect Link, or an error naming the field Composio left out. */
export function parseConnectLink(payload: unknown): ComposioConnectLink {
  return ConnectLinkSchema.parse(payload)
}

/** Reads only the fields needed to confirm ownership before deleting a connection. */
export function parseConnectedAccount(payload: unknown) {
  return z
    .object({
      id: z.string().min(1),
      user_id: z.string().min(1),
      toolkit: z.object({ slug: z.string().min(1) }),
    })
    .parse(payload)
}
