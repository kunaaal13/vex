import {
  type ComposioRequest,
  connectLinkRequest,
  isComposioMcpUrl,
  parseConnectLink,
  parseSession,
  parseSessionToolkitsPage,
  sessionRequest,
  sessionToolkitsRequest,
} from "@vex/core/plugins/composio"
import {
  type ComposioConnectLink,
  type ComposioSession,
  type ComposioSessionToolkit,
  ComposioErrorBody,
} from "@vex/core/plugins/schema"
import { hasKey, isNonEmptyString } from "@vex/core/utils/guards"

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
  async toolkits(sessionId: string, search?: string): Promise<ComposioSessionToolkit[]> {
    const toolkits: ComposioSessionToolkit[] = []
    let cursor: string | undefined

    for (let page = 0; page < MAX_TOOLKIT_PAGES; page += 1) {
      const answer = parseSessionToolkitsPage(
        await this.json(sessionToolkitsRequest(sessionId, { cursor, limit: 50, search })),
      )

      toolkits.push(...answer.items)

      if (!answer.next_cursor) break

      cursor = answer.next_cursor
    }

    return toolkits
  }

  /**
   * The header the session's MCP endpoint authenticates with. The raw API hands back the URL only;
   * the SDK fills this in from the key it was built with, so a raw client sends it itself.
   */
  mcpHeaders(): Record<string, string> {
    return { "x-api-key": this.apiKey }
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
      }),
    )

    if (response.redirected || isRedirect(response.status)) {
      throw new ComposioRefused(REDIRECT_REFUSED)
    }

    if (!response.ok) {
      const reason = await refusalOf(response)

      throw new ComposioRefused(
        `Composio answered ${response.status}${reason ? `: ${reason}` : ""}`,
      )
    }

    try {
      return await response.json()
    } catch {
      throw new ComposioRefused("Composio answered with something that is not JSON.")
    }
  }
}

/** True for a `3xx`, the one status family that would move a request somewhere else. */
function isRedirect(status: number): boolean {
  return status >= 300 && status < 400
}

/** The reason inside Composio's error body, when it sent one; a status alone otherwise. */
async function refusalOf(response: Response): Promise<string | null> {
  const text = await response.text().catch(() => "")
  const body = ComposioErrorBody.safeParse(parseJson(text))

  if (!body.success) return null

  return body.data.error.message ?? body.data.error.slug ?? null
}

/** JSON text → a value, or null for a body that is not JSON. */
function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
